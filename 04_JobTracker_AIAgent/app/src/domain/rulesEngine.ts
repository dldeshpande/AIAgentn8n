import type { Db } from "@/lib/db";
import { rankAttention } from "./attention";
import { evaluateRules, type AppSnapshot, type EventSnapshot, type RuleSettings } from "./rules";
import { createSuggestion } from "./suggestions";

/**
 * Syncs deterministic rule output into storage for one user (call inside withUser).
 * Idempotent: safe to run on every dashboard load and from the scheduled job.
 *  - new rule hits     → INSERT task (existing done/dismissed/snoozed state is preserved)
 *  - still-valid hits  → refresh title/reason text (e.g. "applied 9d ago" → "10d ago")
 *  - hits that vanished (status changed, reply logged, event passed) → task marked 'resolved'
 */
export async function runRulesForUser(db: Db, userId: string, now = new Date()) {
  const settings = (
    await db.query<RuleSettings>("SELECT follow_up_days, stale_days, ghost_days FROM profiles WHERE user_id = $1", [userId])
  ).rows[0] ?? { follow_up_days: 7, stale_days: 21, ghost_days: 14 };

  const apps = (
    await db.query<AppSnapshot>(
      `SELECT a.id, c.name AS company, a.title, a.status::text AS status, a.applied_at, a.deadline_at, a.last_activity_at,
          (SELECT max(occurred_at) FROM communications m WHERE m.application_id = a.id AND m.direction = 'inbound') AS last_inbound_at,
          lo.occurred_at AS last_outbound_at, lo.id AS last_outbound_id,
          (SELECT count(*)::int FROM communications m WHERE m.application_id = a.id AND m.direction = 'outbound'
              AND (a.applied_at IS NULL OR m.occurred_at >= a.applied_at)) AS outbound_since_applied,
          (SELECT count(*)::int FROM application_contacts ac WHERE ac.application_id = a.id) AS contact_count
         FROM applications a
         JOIN companies c ON c.id = a.company_id
         LEFT JOIN LATERAL (
           SELECT m.id, m.occurred_at FROM communications m
            WHERE m.application_id = a.id AND m.direction = 'outbound'
            ORDER BY m.occurred_at DESC LIMIT 1) lo ON true
        WHERE NOT a.archived`,
    )
  ).rows;

  const events = (
    await db.query<EventSnapshot>(
      `SELECT e.id, e.application_id, c.name AS company, a.title, e.type, e.starts_at, e.confirmed
         FROM events e JOIN applications a ON a.id = e.application_id JOIN companies c ON c.id = a.company_id
        WHERE e.starts_at > $1 AND e.starts_at <= $1::timestamptz + interval '48 hours' AND NOT a.archived`,
      [now],
    )
  ).rows;

  const { tasks, suggestions } = evaluateRules(apps, events, settings, now);

  for (const t of tasks) {
    await db.query(
      `INSERT INTO tasks (user_id, application_id, kind, title, reason, due_at, created_by, rule_key)
       VALUES ($1,$2,$3,$4,$5,$6,'rules',$7)
       ON CONFLICT (user_id, rule_key) DO UPDATE
         SET title = EXCLUDED.title, reason = EXCLUDED.reason, updated_at = now()
         WHERE tasks.status = 'open'`,
      [userId, t.application_id, t.kind, t.title, t.reason, t.due_at, t.rule_key],
    );
  }
  await db.query(
    `UPDATE tasks SET status = 'resolved', updated_at = now()
      WHERE created_by = 'rules' AND status = 'open' AND NOT (rule_key = ANY($1::text[]))`,
    [tasks.map((t) => t.rule_key)],
  );

  for (const s of suggestions) {
    await createSuggestion(db, userId, {
      type: s.type, application_id: s.application_id, payload: s.payload, rationale: s.rationale,
      evidence: s.evidence, source: "rules", dedupe_key: s.dedupe_key, confidence: null,
    });
  }
  await db.query(
    "UPDATE agent_suggestions SET status = 'expired', decided_at = now() WHERE status = 'pending' AND expires_at < $1",
    [now],
  );
  return { tasks: tasks.length, suggestions: suggestions.length };
}

export interface AttentionItem {
  id: string;
  application_id: string | null;
  kind: string;
  title: string;
  reason: string | null;
  due_at: Date;
  company: string | null;
  job_title: string | null;
  score: number;
}

export async function attentionQueue(db: Db, now = new Date(), limit = 50): Promise<AttentionItem[]> {
  const { rows } = await db.query<Omit<AttentionItem, "score">>(
    `SELECT t.id, t.application_id, t.kind, t.title, t.reason, t.due_at, c.name AS company, a.title AS job_title
       FROM tasks t
       LEFT JOIN applications a ON a.id = t.application_id
       LEFT JOIN companies c ON c.id = a.company_id
      WHERE t.status = 'open'
        AND (t.snoozed_until IS NULL OR t.snoozed_until <= $1)
        AND (t.created_by = 'rules' OR t.due_at <= $1::timestamptz + interval '2 days')`,
    [now],
  );
  return rankAttention(rows, now).slice(0, limit);
}
