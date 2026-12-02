import { AppError, type Db } from "@/lib/db";
import {
  CLOSED_STATUSES, type AppStatus, type ApplicationInput,
} from "@/lib/schemas";
import { findDuplicates, type DedupeCandidate, type DuplicateMatch } from "./dedupe";
import { normalizeCompany, normalizeTitle, urlHash } from "./normalize";

/**
 * Application service. Used by REST handlers and (later) by agent tools, so validation,
 * RLS and audit behave identically for UI actions and approved agent actions.
 * Every function receives a `Db` from `withUser`, i.e. a transaction with RLS context set.
 */

export interface ApplicationRow {
  id: string;
  company_id: string;
  company: string;
  title: string;
  status: AppStatus;
  stage_order: number;
  location: string | null;
  remote_type: string | null;
  salary_min: string | null;
  salary_max: string | null;
  salary_currency: string | null;
  salary_period: string | null;
  source: string | null;
  source_url: string | null;
  application_url: string | null;
  job_description: string | null;
  jd_summary: string | null;
  skills_required: string[];
  skills_nice: string[];
  saved_at: Date;
  applied_at: Date | null;
  deadline_at: Date | null;
  closed_at: Date | null;
  last_activity_at: Date;
  priority: number;
  tags: string[];
  version: number;
  created_at: Date;
  next_event_at?: Date | null;
}

const SELECT_APP = `
  SELECT a.*, c.name AS company,
    (SELECT min(e.starts_at) FROM events e WHERE e.application_id = a.id AND e.starts_at > now()) AS next_event_at
  FROM applications a JOIN companies c ON c.id = a.company_id`;

export interface ListFilters {
  status?: AppStatus[];
  q?: string;
  includeArchived?: boolean;
  sort?: "last_activity" | "applied" | "company" | "created";
}

export async function listApplications(db: Db, f: ListFilters = {}): Promise<ApplicationRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!f.includeArchived) where.push("NOT a.archived");
  if (f.status?.length) {
    params.push(f.status);
    where.push(`a.status = ANY($${params.length}::app_status[])`);
  }
  if (f.q) {
    params.push(`%${f.q.replace(/[%_\\]/g, (m) => "\\" + m)}%`);
    where.push(`(a.title ILIKE $${params.length} OR c.name ILIKE $${params.length} OR a.location ILIKE $${params.length})`);
  }
  const order = {
    last_activity: "a.last_activity_at DESC",
    applied: "a.applied_at DESC NULLS LAST",
    company: "c.name ASC, a.title ASC",
    created: "a.created_at DESC",
  }[f.sort ?? "last_activity"];
  const sql = `${SELECT_APP} ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY ${f.status?.length === 1 ? "a.stage_order ASC, " : ""}${order} LIMIT 1000`;
  return (await db.query<ApplicationRow>(sql, params)).rows;
}

export async function getApplication(db: Db, id: string): Promise<ApplicationRow> {
  const { rows } = await db.query<ApplicationRow>(`${SELECT_APP} WHERE a.id = $1`, [id]);
  if (!rows[0]) throw new AppError(404, "not_found", "Application not found");
  return rows[0];
}

export async function getApplicationDetail(db: Db, id: string) {
  const application = await getApplication(db, id);
  const [history, notes, events, contacts, communications, suggestions] = await Promise.all([
    db.query("SELECT * FROM status_history WHERE application_id = $1 ORDER BY changed_at", [id]),
    db.query("SELECT * FROM notes WHERE application_id = $1 ORDER BY created_at DESC", [id]),
    db.query("SELECT * FROM events WHERE application_id = $1 ORDER BY starts_at", [id]),
    db.query(
      `SELECT c.*, ac.role FROM application_contacts ac JOIN contacts c ON c.id = ac.contact_id
        WHERE ac.application_id = $1 ORDER BY c.name`, [id]),
    db.query("SELECT * FROM communications WHERE application_id = $1 ORDER BY occurred_at DESC", [id]),
    db.query(
      "SELECT * FROM agent_suggestions WHERE application_id = $1 AND status = 'pending' ORDER BY created_at DESC", [id]),
  ]);
  return {
    application,
    history: history.rows,
    notes: notes.rows,
    events: events.rows,
    contacts: contacts.rows,
    communications: communications.rows,
    suggestions: suggestions.rows,
  };
}

async function getOrCreateCompany(db: Db, userId: string, name: string): Promise<string> {
  const normalized = normalizeCompany(name) || name.trim().toLowerCase();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO companies (user_id, name, normalized_name) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, normalized_name) DO UPDATE SET normalized_name = EXCLUDED.normalized_name
     RETURNING id`,
    [userId, name.trim(), normalized],
  );
  return rows[0].id;
}

export async function checkDuplicates(
  db: Db,
  input: { company: string; title: string; source_url?: string | null },
  excludeId?: string,
): Promise<DuplicateMatch[]> {
  const { rows } = await db.query<DedupeCandidate>(
    `SELECT a.id, c.name AS company, a.title, a.status, a.source_url_hash, a.created_at
       FROM applications a JOIN companies c ON c.id = a.company_id
      WHERE NOT a.archived AND (c.normalized_name = $1 OR a.source_url_hash = $2)`,
    [normalizeCompany(input.company), urlHash(input.source_url)],
  );
  return findDuplicates(input, rows, excludeId);
}

export async function createApplication(
  db: Db,
  userId: string,
  input: ApplicationInput,
  opts: { allowDuplicate?: boolean } = {},
): Promise<ApplicationRow> {
  const duplicates = await checkDuplicates(db, input);
  if (duplicates.some((d) => d.reason === "same_url")) {
    throw new AppError(409, "duplicate_url", "You already saved this job posting.", { duplicates });
  }
  if (duplicates.length && !opts.allowDuplicate) {
    throw new AppError(409, "possible_duplicate", "A similar application already exists.", { duplicates });
  }

  const companyId = await getOrCreateCompany(db, userId, input.company);
  const status = input.status ?? "saved";
  // Saving straight into a post-application stage without a date means "I applied just now".
  const appliedAt = input.applied_at ?? (status !== "saved" && status !== "withdrawn" ? new Date().toISOString() : null);
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO applications (
        user_id, company_id, title, normalized_title, status, location, remote_type,
        salary_min, salary_max, salary_currency, salary_period, source, source_url, source_url_hash,
        application_url, job_description, jd_summary, skills_required, skills_nice,
        applied_at, deadline_at, closed_at, priority, tags, extraction_meta, stage_order)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,
        extract(epoch from now()))
     RETURNING id`,
    [
      userId, companyId, input.title, normalizeTitle(input.title), status, input.location ?? null,
      input.remote_type ?? null, input.salary_min ?? null, input.salary_max ?? null,
      input.salary_currency ?? null, input.salary_period ?? null, input.source ?? null,
      input.source_url ?? null, urlHash(input.source_url), input.application_url ?? null,
      input.job_description ?? null, input.jd_summary ?? null, input.skills_required ?? [],
      input.skills_nice ?? [], appliedAt, input.deadline_at ?? null,
      CLOSED_STATUSES.includes(status) ? new Date() : null, input.priority ?? 0, input.tags ?? [],
      input.extraction_meta ?? null,
    ],
  );
  const id = rows[0].id;
  await db.query(
    `INSERT INTO status_history (user_id, application_id, from_status, to_status, changed_by)
     VALUES ($1, $2, NULL, $3, 'user')`,
    [userId, id, status],
  );
  return getApplication(db, id);
}

const PATCHABLE = new Set([
  "title", "location", "remote_type", "salary_min", "salary_max", "salary_currency", "salary_period",
  "source", "source_url", "application_url", "job_description", "jd_summary", "skills_required",
  "skills_nice", "applied_at", "deadline_at", "priority", "tags",
]);

export async function updateApplication(
  db: Db,
  userId: string,
  id: string,
  version: number,
  fields: Record<string, unknown>,
): Promise<ApplicationRow> {
  const current = await getApplication(db, id);
  if (current.version !== version) {
    throw new AppError(409, "version_conflict", "This application was changed elsewhere. Reload and try again.");
  }
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (col: string, value: unknown) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (key === "company") {
      set("company_id", await getOrCreateCompany(db, userId, String(value)));
    } else if (PATCHABLE.has(key)) {
      set(key, value);
      if (key === "title") set("normalized_title", normalizeTitle(String(value)));
      if (key === "source_url") set("source_url_hash", urlHash(value as string | null));
    }
  }
  const min = fields.salary_min !== undefined ? fields.salary_min : current.salary_min;
  const max = fields.salary_max !== undefined ? fields.salary_max : current.salary_max;
  if (min != null && max != null && Number(min) > Number(max)) {
    throw new AppError(422, "invalid_salary", "Minimum salary must not exceed maximum salary.");
  }
  if (!sets.length) return current;
  params.push(id, version);
  const { rowCount } = await db.query(
    `UPDATE applications SET ${sets.join(", ")}, updated_at = now(), last_activity_at = now(),
        version = version + 1
      WHERE id = $${params.length - 1} AND version = $${params.length}`,
    params,
  );
  if (rowCount === 0) throw new AppError(409, "version_conflict", "This application was changed elsewhere.");
  return getApplication(db, id);
}

export async function changeStatus(
  db: Db,
  userId: string,
  id: string,
  to: AppStatus,
  opts: { by?: "user" | "agent_approved" | "system"; stageOrder?: number; suggestionId?: string } = {},
): Promise<ApplicationRow> {
  const current = await getApplication(db, id);
  if (current.status === to) {
    if (opts.stageOrder !== undefined) {
      await db.query("UPDATE applications SET stage_order = $1 WHERE id = $2", [opts.stageOrder, id]);
    }
    return getApplication(db, id);
  }
  await db.query(
    `UPDATE applications SET
        status = $1::app_status,
        stage_order = COALESCE($2::double precision, extract(epoch from now())),
        applied_at = CASE WHEN applied_at IS NULL AND $1::app_status NOT IN ('saved', 'withdrawn') THEN now() ELSE applied_at END,
        closed_at = CASE WHEN $1::app_status = ANY($3::app_status[]) THEN now() ELSE NULL END,
        last_activity_at = now(), updated_at = now(), version = version + 1
      WHERE id = $4`,
    [to, opts.stageOrder ?? null, CLOSED_STATUSES, id],
  );
  await db.query(
    `INSERT INTO status_history (user_id, application_id, from_status, to_status, changed_by, suggestion_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, id, current.status, to, opts.by ?? "user", opts.suggestionId ?? null],
  );
  // A manual status change supersedes any pending AI status suggestion for this application.
  await db.query(
    `UPDATE agent_suggestions SET status = 'expired', decided_at = now(), decision_reason = 'superseded by status change'
      WHERE application_id = $1 AND type = 'status_change' AND status = 'pending'`,
    [id],
  );
  return getApplication(db, id);
}

export async function deleteApplication(db: Db, id: string): Promise<void> {
  const { rowCount } = await db.query("DELETE FROM applications WHERE id = $1", [id]);
  if (rowCount === 0) throw new AppError(404, "not_found", "Application not found");
}

export async function touch(db: Db, applicationId: string): Promise<void> {
  await db.query("UPDATE applications SET last_activity_at = now() WHERE id = $1", [applicationId]);
}

export async function addNote(db: Db, userId: string, applicationId: string, body: string, by: "user" | "agent" = "user") {
  await getApplication(db, applicationId);
  const { rows } = await db.query(
    "INSERT INTO notes (user_id, application_id, body, created_by) VALUES ($1, $2, $3, $4) RETURNING *",
    [userId, applicationId, body, by],
  );
  await touch(db, applicationId);
  return rows[0];
}

export async function addEvent(db: Db, userId: string, applicationId: string, e: Record<string, unknown>) {
  await getApplication(db, applicationId);
  const { rows } = await db.query(
    `INSERT INTO events (user_id, application_id, type, title, starts_at, ends_at, location, meeting_url, confirmed, prep_notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [userId, applicationId, e.type, e.title ?? null, e.starts_at, e.ends_at ?? null, e.location ?? null,
      e.meeting_url ?? null, e.confirmed ?? false, e.prep_notes ?? null],
  );
  await touch(db, applicationId);
  return rows[0];
}

export async function addContact(db: Db, userId: string, applicationId: string, c: Record<string, unknown>) {
  const app = await getApplication(db, applicationId);
  const { rows } = await db.query(
    `INSERT INTO contacts (user_id, company_id, name, email, title, linkedin_url)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [userId, app.company_id, c.name, c.email ?? null, c.title ?? null, c.linkedin_url ?? null],
  );
  await db.query(
    "INSERT INTO application_contacts (user_id, application_id, contact_id, role) VALUES ($1,$2,$3,$4)",
    [userId, applicationId, rows[0].id, c.role ?? "recruiter"],
  );
  await touch(db, applicationId);
  return { ...rows[0], role: c.role ?? "recruiter" };
}

export async function logCommunication(
  db: Db,
  userId: string,
  applicationId: string,
  c: Record<string, unknown>,
  loggedBy: "user" | "agent_approved" = "user",
) {
  await getApplication(db, applicationId);
  const { rows } = await db.query(
    `INSERT INTO communications (user_id, application_id, contact_id, direction, channel, subject, body_text, occurred_at, logged_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8, now()),$9) RETURNING *`,
    [userId, applicationId, c.contact_id ?? null, c.direction, c.channel ?? "email", c.subject ?? null,
      c.body_text ?? null, c.occurred_at ?? null, loggedBy],
  );
  await touch(db, applicationId);
  return rows[0];
}

export async function pipelineCounts(db: Db): Promise<Record<string, number>> {
  const { rows } = await db.query<{ status: string; n: string }>(
    "SELECT status, count(*) AS n FROM applications WHERE NOT archived GROUP BY status",
  );
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

export async function upcomingEvents(db: Db, days = 7) {
  const { rows } = await db.query(
    `SELECT e.*, a.title, c.name AS company FROM events e
       JOIN applications a ON a.id = e.application_id JOIN companies c ON c.id = a.company_id
      WHERE e.starts_at > now() AND e.starts_at < now() + make_interval(days => $1)
      ORDER BY e.starts_at LIMIT 20`,
    [days],
  );
  return rows;
}
