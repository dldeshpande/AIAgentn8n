import { createHash } from "node:crypto";
import { z } from "zod";
import { AppError, type Db } from "@/lib/db";
import { STATUSES } from "@/lib/schemas";
import { changeStatus, getApplication, logCommunication, updateApplication } from "./applications";

/**
 * Suggestions are the Suggestive / Approval-based tiers of the agent.
 *
 *   pending ──approve──▶ (executor) ──▶ executed | failed
 *      ├──reject──▶ rejected        └─ every attempt is written to agent_actions (append-only)
 *      └──TTL / superseded──▶ expired
 *
 * Guarantees enforced here, in code, not in a prompt:
 *  - Nothing in a suggestion changes user data until the user approves that exact payload
 *    (the client must echo payload_hash; edits are re-validated per type).
 *  - A status change must cite evidence that exists in the user's own records, and the
 *    application must still be in the status the suggestion was made for.
 *  - The executor is the only code path that applies a suggestion; the LLM never calls it.
 */

export type SuggestionType = "status_change" | "follow_up" | "field_update" | "merge_duplicate";

export interface NewSuggestion {
  type: SuggestionType;
  application_id: string | null;
  payload: Record<string, unknown>;
  rationale: string;
  evidence: { kind: string; id: string }[];
  source: "rules" | "llm" | "user";
  dedupe_key?: string | null;
  confidence?: number | null;
}

export function hashPayload(payload: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]))
        : v;
  return createHash("sha256").update(JSON.stringify(stable(payload))).digest("hex");
}

const PAYLOAD_SCHEMAS = {
  status_change: z.object({ to_status: z.enum(STATUSES), from_status: z.enum(STATUSES) }),
  follow_up: z.object({
    to_email: z.string().nullable(),
    to_name: z.string().nullable(),
    contact_id: z.string().nullable(),
    subject: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(10_000),
  }),
  field_update: z.object({ version: z.number().int(), fields: z.record(z.string(), z.unknown()) }),
  merge_duplicate: z.object({ keep_id: z.uuid(), archive_id: z.uuid() }),
} satisfies Record<SuggestionType, z.ZodType>;

/** Fields the user may edit before approving; everything else is fixed by the suggestion. */
const EDITABLE: Record<SuggestionType, string[]> = {
  status_change: [],
  follow_up: ["subject", "body", "to_email", "to_name"],
  field_update: ["fields"],
  merge_duplicate: [],
};

export async function createSuggestion(db: Db, userId: string, s: NewSuggestion) {
  const payload = PAYLOAD_SCHEMAS[s.type].parse(s.payload);
  if (s.type === "status_change" && s.evidence.length === 0) {
    throw new AppError(422, "evidence_required", "Status suggestions must cite evidence.");
  }
  const { rows } = await db.query(
    `INSERT INTO agent_suggestions
       (user_id, type, application_id, payload, payload_hash, rationale, evidence, confidence, source, dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (user_id, dedupe_key) DO NOTHING
     RETURNING *`,
    [userId, s.type, s.application_id, payload, hashPayload(payload), s.rationale, JSON.stringify(s.evidence),
      s.confidence ?? null, s.source, s.dedupe_key ?? null],
  );
  return rows[0] ?? null;
}

export async function listPendingSuggestions(db: Db) {
  const { rows } = await db.query(
    `SELECT s.*, a.title AS job_title, c.name AS company, a.status AS current_status
       FROM agent_suggestions s
       LEFT JOIN applications a ON a.id = s.application_id
       LEFT JOIN companies c ON c.id = a.company_id
      WHERE s.status = 'pending' AND s.expires_at > now()
      ORDER BY s.created_at DESC`,
  );
  return rows;
}

export async function rejectSuggestion(db: Db, id: string, reason: string | null) {
  const { rowCount } = await db.query(
    `UPDATE agent_suggestions SET status = 'rejected', decided_at = now(), decision_reason = $2
      WHERE id = $1 AND status = 'pending'`,
    [id, reason],
  );
  if (rowCount === 0) throw new AppError(409, "not_pending", "This suggestion is no longer pending.");
}

interface SuggestionRow {
  id: string;
  type: SuggestionType;
  application_id: string | null;
  payload: Record<string, unknown>;
  payload_hash: string;
  evidence: { kind: string; id: string }[];
  status: string;
  expires_at: Date;
}

export async function approveSuggestion(
  db: Db,
  userId: string,
  id: string,
  input: { payload_hash: string; edited_payload?: Record<string, unknown> | null },
) {
  const { rows } = await db.query<SuggestionRow>("SELECT * FROM agent_suggestions WHERE id = $1 FOR UPDATE", [id]);
  const s = rows[0];
  if (!s) throw new AppError(404, "not_found", "Suggestion not found");
  if (s.status !== "pending") throw new AppError(409, "not_pending", `This suggestion is already ${s.status}.`);
  if (new Date(s.expires_at) <= new Date()) throw new AppError(409, "expired", "This suggestion has expired.");
  if (input.payload_hash !== s.payload_hash) {
    throw new AppError(409, "payload_changed", "The suggestion changed since you opened it. Reload and review it again.");
  }

  // Apply user edits to editable fields only, then re-validate.
  let payload = s.payload;
  if (input.edited_payload) {
    const allowed = EDITABLE[s.type];
    const extra = Object.keys(input.edited_payload).filter((k) => !allowed.includes(k));
    if (extra.length) throw new AppError(422, "not_editable", `These fields can't be edited: ${extra.join(", ")}`);
    payload = PAYLOAD_SCHEMAS[s.type].parse({ ...payload, ...input.edited_payload }) as Record<string, unknown>;
  }

  await db.query(
    "UPDATE agent_suggestions SET status = 'approved', decided_at = now(), payload = $2, payload_hash = $3 WHERE id = $1",
    [id, payload, hashPayload(payload)],
  );

  await db.query("SAVEPOINT execute_suggestion");
  try {
    const result = await execute(db, userId, s, payload);
    await db.query("RELEASE SAVEPOINT execute_suggestion");
    await db.query("UPDATE agent_suggestions SET status = 'executed' WHERE id = $1", [id]);
    await db.query(
      `INSERT INTO agent_actions (user_id, suggestion_id, tool, input, result, status, approved_by_user)
       VALUES ($1,$2,$3,$4,$5,'executed',true)`,
      [userId, id, s.type, payload, result],
    );
    return { status: "executed" as const, result };
  } catch (err) {
    await db.query("ROLLBACK TO SAVEPOINT execute_suggestion");
    const message = err instanceof Error ? err.message : String(err);
    await db.query("UPDATE agent_suggestions SET status = 'failed', decision_reason = $2 WHERE id = $1", [id, message]);
    await db.query(
      `INSERT INTO agent_actions (user_id, suggestion_id, tool, input, result, status, approved_by_user)
       VALUES ($1,$2,$3,$4,$5,'failed',true)`,
      [userId, id, s.type, payload, { error: message }],
    );
    return { status: "failed" as const, error: message };
  }
}

async function execute(db: Db, userId: string, s: SuggestionRow, payload: Record<string, unknown>) {
  if (!s.application_id) throw new AppError(422, "no_target", "Suggestion has no target application.");
  switch (s.type) {
    case "status_change": {
      const p = payload as z.infer<typeof PAYLOAD_SCHEMAS.status_change>;
      await assertEvidenceExists(db, s.evidence);
      const app = await getApplication(db, s.application_id);
      if (app.status !== p.from_status) {
        throw new AppError(409, "stale_suggestion",
          `Application is now "${app.status}", not "${p.from_status}" as when this was suggested.`);
      }
      const updated = await changeStatus(db, userId, s.application_id, p.to_status, {
        by: "agent_approved", suggestionId: s.id,
      });
      return { application_id: updated.id, status: updated.status };
    }
    case "follow_up": {
      // MVP: the user sends the email from their own mail client; approving records it as sent.
      const p = payload as z.infer<typeof PAYLOAD_SCHEMAS.follow_up>;
      const comm = await logCommunication(db, userId, s.application_id, {
        direction: "outbound", channel: "email", subject: p.subject, body_text: p.body, contact_id: p.contact_id,
      }, "agent_approved");
      await db.query(
        `UPDATE tasks SET status = 'done', updated_at = now()
          WHERE application_id = $1 AND kind = 'follow_up' AND status = 'open'`,
        [s.application_id],
      );
      return { communication_id: comm.id };
    }
    case "field_update": {
      const p = payload as z.infer<typeof PAYLOAD_SCHEMAS.field_update>;
      const updated = await updateApplication(db, userId, s.application_id, p.version, p.fields);
      return { application_id: updated.id, version: updated.version };
    }
    case "merge_duplicate": {
      const p = payload as z.infer<typeof PAYLOAD_SCHEMAS.merge_duplicate>;
      const archived = await getApplication(db, p.archive_id);
      await getApplication(db, p.keep_id);
      await db.query("UPDATE applications SET archived = true, updated_at = now() WHERE id = $1", [p.archive_id]);
      await db.query(
        "INSERT INTO notes (user_id, application_id, body, created_by) VALUES ($1,$2,$3,'agent')",
        [userId, p.keep_id, `Merged duplicate entry "${archived.company} — ${archived.title}" (archived).`],
      );
      return { kept: p.keep_id, archived: p.archive_id };
    }
  }
}

async function assertEvidenceExists(db: Db, evidence: { kind: string; id: string }[]) {
  if (!evidence.length) throw new AppError(422, "evidence_required", "No evidence attached to this suggestion.");
  for (const e of evidence) {
    const table = { communication: "communications", note: "notes", event: "events" }[e.kind];
    if (!table) throw new AppError(422, "bad_evidence", `Unknown evidence type ${e.kind}`);
    const { rowCount } = await db.query(`SELECT 1 FROM ${table} WHERE id = $1`, [e.id]);
    if (!rowCount) throw new AppError(422, "evidence_missing", "The record this suggestion was based on no longer exists.");
  }
}
