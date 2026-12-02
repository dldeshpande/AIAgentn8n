/**
 * Reminder & attention rules — pure, deterministic functions (no I/O, no LLM).
 *
 * The rules engine (rulesEngine.ts) loads snapshots, calls `evaluateRules`, and syncs the output
 * into `tasks` (idempotent by rule_key) and `agent_suggestions` (idempotent by dedupe_key).
 * Each rule_key encodes the facts it was derived from, so a reminder re-arms naturally after new
 * activity instead of nagging about the same thing twice.
 */

export interface AppSnapshot {
  id: string;
  company: string;
  title: string;
  status: string;
  applied_at: Date | null;
  deadline_at: Date | null;
  last_activity_at: Date;
  last_inbound_at: Date | null;
  last_outbound_at: Date | null;
  last_outbound_id: string | null;
  outbound_since_applied: number;
  contact_count: number;
}

export interface EventSnapshot {
  id: string;
  application_id: string;
  company: string;
  title: string;
  type: "interview" | "assessment" | "deadline" | "other";
  starts_at: Date;
  confirmed: boolean;
}

export interface RuleSettings {
  follow_up_days: number;
  stale_days: number;
  ghost_days: number;
}

export type TaskKind = "event" | "deadline" | "follow_up" | "stale" | "missing_info";

export interface TaskHit {
  rule_key: string;
  kind: TaskKind;
  application_id: string;
  title: string;
  reason: string;
  due_at: Date;
}

export interface SuggestionHit {
  dedupe_key: string;
  application_id: string;
  type: "status_change";
  payload: { to_status: "ghosted"; from_status: string };
  rationale: string;
  evidence: { kind: "communication"; id: string }[];
}

export const SECOND_FOLLOW_UP_DAYS = 7;
const DAY = 86_400_000;
const HOUR = 3_600_000;

const FOLLOW_UP_STATUSES = new Set(["applied", "screening"]);
const STALE_STATUSES = new Set(["applied", "screening", "interviewing"]);
const CLOSED = new Set(["accepted", "declined", "rejected", "withdrawn", "ghosted"]);

const days = (ms: number) => Math.floor(ms / DAY);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const label = (a: { company: string; title: string }) => `${a.company} — ${a.title}`;

export function relativeTime(target: Date, now: Date): string {
  const diff = target.getTime() - now.getTime();
  const abs = Math.abs(diff);
  const unit = abs < DAY ? `${Math.max(1, Math.round(abs / HOUR))}h` : `${Math.round(abs / DAY)}d`;
  return diff >= 0 ? `in ${unit}` : `${unit} ago`;
}

export function evaluateRules(
  apps: AppSnapshot[],
  events: EventSnapshot[],
  settings: RuleSettings,
  now: Date,
): { tasks: TaskHit[]; suggestions: SuggestionHit[] } {
  const tasks: TaskHit[] = [];
  const suggestions: SuggestionHit[] = [];

  for (const a of apps) {
    if (CLOSED.has(a.status)) continue;
    let followUpPending = false;

    // ── Follow-ups: applied N days ago with no reply → nudge #1; 7 days later → nudge #2;
    //    no reply after the last nudge → *suggest* Ghosted (never applied automatically).
    if (FOLLOW_UP_STATUSES.has(a.status) && a.applied_at) {
      const lastTouch = a.last_outbound_at && a.last_outbound_at > a.applied_at ? a.last_outbound_at : a.applied_at;
      const repliedSince = a.last_inbound_at !== null && a.last_inbound_at >= lastTouch;
      if (!repliedSince) {
        if (a.outbound_since_applied === 0) {
          const due = new Date(a.applied_at.getTime() + settings.follow_up_days * DAY);
          if (now >= due) {
            followUpPending = true;
            tasks.push({
              rule_key: `follow_up:${a.id}:1`, kind: "follow_up", application_id: a.id,
              title: `Follow up · ${label(a)}`,
              reason: `Applied ${days(now.getTime() - a.applied_at.getTime())}d ago, no response recorded`,
              due_at: due,
            });
          }
        } else if (a.outbound_since_applied === 1 && a.last_outbound_at) {
          const due = new Date(a.last_outbound_at.getTime() + SECOND_FOLLOW_UP_DAYS * DAY);
          if (now >= due) {
            followUpPending = true;
            tasks.push({
              rule_key: `follow_up:${a.id}:2`, kind: "follow_up", application_id: a.id,
              title: `Final follow-up · ${label(a)}`,
              reason: `First follow-up sent ${days(now.getTime() - a.last_outbound_at.getTime())}d ago, no reply recorded`,
              due_at: due,
            });
          }
        } else if (a.last_outbound_at && a.last_outbound_id) {
          const silentDays = days(now.getTime() - a.last_outbound_at.getTime());
          if (silentDays >= settings.ghost_days) {
            suggestions.push({
              dedupe_key: `ghosted:${a.id}:${a.last_outbound_id}`, application_id: a.id,
              type: "status_change", payload: { to_status: "ghosted", from_status: a.status },
              rationale: `${a.outbound_since_applied} follow-ups sent; no reply recorded in the ${silentDays} days since the last one.`,
              evidence: [{ kind: "communication", id: a.last_outbound_id }],
            });
          }
        }
      }
    }

    // ── Application deadline for a job not yet applied to.
    if (a.status === "saved" && a.deadline_at) {
      const until = a.deadline_at.getTime() - now.getTime();
      if (until > 0 && until <= 48 * HOUR) {
        tasks.push({
          rule_key: `deadline:${a.id}:${isoDay(a.deadline_at)}`, kind: "deadline", application_id: a.id,
          title: `Apply before deadline · ${label(a)}`,
          reason: `Application deadline ${relativeTime(a.deadline_at, now)}`,
          due_at: a.deadline_at,
        });
      }
    }

    // ── Stale: no activity for stale_days (skipped when a follow-up already covers it).
    if (STALE_STATUSES.has(a.status) && !followUpPending) {
      const idle = days(now.getTime() - a.last_activity_at.getTime());
      if (idle >= settings.stale_days) {
        tasks.push({
          rule_key: `stale:${a.id}:${isoDay(a.last_activity_at)}`, kind: "stale", application_id: a.id,
          title: `No activity for ${idle} days · ${label(a)}`,
          reason: "Update the status, follow up, or close it to keep your pipeline accurate",
          due_at: new Date(a.last_activity_at.getTime() + settings.stale_days * DAY),
        });
      }
    }

    // ── Missing information that the rest of the system depends on.
    if (a.status !== "saved" && !a.applied_at) {
      tasks.push({
        rule_key: `missing:${a.id}:applied_at`, kind: "missing_info", application_id: a.id,
        title: `Add applied date · ${label(a)}`,
        reason: "Follow-up reminders and analytics need the date you applied",
        due_at: now,
      });
    }
    if ((a.status === "interviewing" || a.status === "offer") && a.contact_count === 0) {
      tasks.push({
        rule_key: `missing:${a.id}:contact`, kind: "missing_info", application_id: a.id,
        title: `Add a contact · ${label(a)}`,
        reason: "You're interviewing but no recruiter or hiring manager is recorded",
        due_at: now,
      });
    }
  }

  // ── Upcoming interviews (24h) and assessments/deadlines (48h).
  for (const e of events) {
    const until = e.starts_at.getTime() - now.getTime();
    const window = e.type === "interview" ? 24 * HOUR : 48 * HOUR;
    if (until <= 0 || until > window) continue;
    const what = e.type === "interview" ? "Interview" : e.type === "assessment" ? "Assessment due" : "Deadline";
    tasks.push({
      rule_key: `event:${e.id}:${e.starts_at.toISOString()}`, kind: "event", application_id: e.application_id,
      title: `${what} ${relativeTime(e.starts_at, now)} · ${label(e)}`,
      reason: e.type === "interview" && !e.confirmed
        ? "Time not marked as confirmed — confirm it with the recruiter"
        : "Review the job description and your notes",
      due_at: e.starts_at,
    });
  }

  return { tasks, suggestions };
}
