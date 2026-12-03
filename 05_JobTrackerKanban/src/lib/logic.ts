import { CLOSED_STAGES, STAGE_IDS } from "./stages";
import type { Filters, Job, Priority, SortMode, Stage } from "./types";

const DAY = 86_400_000;
const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Local calendar date as YYYY-MM-DD. */
export function isoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Whole days from local date `a` to local date `b` (YYYY-MM-DD strings). */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / DAY);
}

export function initials(company: string): string {
  const words = company.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function formatSalary(min?: number, max?: number): string | null {
  const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  if (min && max) return `${k(min)}–${k(max)}`;
  if (min) return `${k(min)}+`;
  if (max) return `up to ${k(max)}`;
  return null;
}

/* ---------------- reminders ---------------- */

export type Reminder =
  | { kind: "overdue"; days: number }
  | { kind: "today" }
  | { kind: "soon"; days: number }
  | { kind: "stale"; days: number };

export const STALE_DAYS = 14;

/** Deterministic reminders for a card, from its dates only. */
export function reminders(job: Job, now: Date): Reminder[] {
  if (CLOSED_STAGES.includes(job.stage)) return [];
  const out: Reminder[] = [];
  const today = isoDate(now);
  if (job.followUpAt) {
    const d = daysBetween(today, job.followUpAt);
    if (d < 0) out.push({ kind: "overdue", days: -d });
    else if (d === 0) out.push({ kind: "today" });
    else if (d <= 2) out.push({ kind: "soon", days: d });
  }
  const idle = Math.floor((now.getTime() - new Date(job.updatedAt).getTime()) / DAY);
  if (idle >= STALE_DAYS) out.push({ kind: "stale", days: idle });
  return out;
}

/** A reminder that needs action now (soon-ish follow-ups are informational). */
export const isActionable = (r: Reminder) => r.kind !== "soon";

export function reminderLabel(r: Reminder): string {
  switch (r.kind) {
    case "overdue": return `Follow-up ${r.days}d overdue`;
    case "today": return "Follow up today";
    case "soon": return `Follow up in ${r.days}d`;
    case "stale": return `Stale ${r.days}d`;
  }
}

/* ---------------- filter & sort ---------------- */

export function matchesFilters(job: Job, f: Filters, now: Date): boolean {
  const q = f.query.trim().toLowerCase();
  if (q) {
    const hay = [job.company, job.role, job.location ?? "", job.notes ?? "", ...job.tags].join(" ").toLowerCase();
    if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  if (f.priority !== "all" && job.priority !== f.priority) return false;
  if (f.tag !== "all" && !job.tags.includes(f.tag)) return false;
  if (f.remoteOnly && !job.remote) return false;
  if (f.remindersOnly && !reminders(job, now).some(isActionable)) return false;
  return true;
}

export function sortJobs(jobs: Job[], mode: SortMode | "manual"): Job[] {
  const list = [...jobs];
  switch (mode) {
    case "manual": return list.sort((a, b) => a.order - b.order);
    case "newest": return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    case "oldest": return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    case "company": return list.sort((a, b) => a.company.localeCompare(b.company, undefined, { sensitivity: "base" }));
    case "priority":
      return list.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.createdAt.localeCompare(a.createdAt));
  }
}

export function allTags(jobs: Job[]): string[] {
  return [...new Set(jobs.flatMap((j) => j.tags))].sort((a, b) => a.localeCompare(b));
}

/* ---------------- moves ---------------- */

/**
 * Move a job to `to` at position `index` within that column's manual order.
 * Logs a history entry when the stage changes and stamps appliedAt on first apply.
 */
export function moveJob(jobs: Job[], id: string, to: Stage, index: number | null, now: Date): Job[] {
  const job = jobs.find((j) => j.id === id);
  if (!job) return jobs;
  const stamp = now.toISOString();
  const changed = job.stage !== to;
  const column = sortJobs(jobs.filter((j) => j.stage === to && j.id !== id), "manual");
  const at = index === null ? column.length : Math.max(0, Math.min(index, column.length));
  const moved: Job = changed
    ? {
        ...job,
        stage: to,
        updatedAt: stamp,
        history: [...job.history, { stage: to, at: stamp }],
        appliedAt: job.appliedAt ?? (to !== "wishlist" ? isoDate(now) : undefined),
      }
    : job;
  column.splice(at, 0, moved);
  const orders = new Map(column.map((j, i) => [j.id, i]));
  return jobs.map((j) => (j.id === id ? { ...moved, order: orders.get(id)! } : orders.has(j.id) ? { ...j, order: orders.get(j.id)! } : j));
}

/* ---------------- stats ---------------- */

const reached = (job: Job, stages: Stage[]) =>
  stages.includes(job.stage) || job.history.some((h) => stages.includes(h.stage));

export interface Stats {
  total: number;
  applied: number;
  interviews: number;
  offers: number;
  interviewRate: number | null; // 0..1
  responseRate: number | null; // 0..1
  avgDaysToInterview: number | null;
  reminders: number;
}

export function computeStats(jobs: Job[], now: Date): Stats {
  const applied = jobs.filter((j) => j.stage !== "wishlist" || j.history.some((h) => h.stage !== "wishlist"));
  const interviews = applied.filter((j) => reached(j, ["interview", "offer"]));
  const responded = applied.filter((j) => reached(j, ["interview", "offer", "rejected"]));
  const gaps: number[] = [];
  for (const j of interviews) {
    const first = j.history.find((h) => h.stage === "interview");
    const start = j.appliedAt;
    if (first && start) {
      const d = daysBetween(start, isoDate(new Date(first.at)));
      if (d >= 0) gaps.push(d);
    }
  }
  return {
    total: jobs.length,
    applied: applied.length,
    interviews: interviews.length,
    offers: jobs.filter((j) => j.stage === "offer").length,
    interviewRate: applied.length ? interviews.length / applied.length : null,
    responseRate: applied.length ? responded.length / applied.length : null,
    avgDaysToInterview: gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null,
    reminders: jobs.filter((j) => reminders(j, now).some(isActionable)).length,
  };
}

/** How many jobs ever reached each stage (pipeline funnel). */
export function funnel(jobs: Job[]): Record<Stage, number> {
  const out = Object.fromEntries(STAGE_IDS.map((s) => [s, 0])) as Record<Stage, number>;
  for (const j of jobs) {
    const seen = new Set<Stage>([j.stage, ...j.history.map((h) => h.stage)]);
    for (const s of seen) out[s]++;
  }
  return out;
}

/** Applications per week (by appliedAt) for the last `weeks` weeks, oldest first. Weeks start Monday. */
export function weeklyApplications(jobs: Job[], now: Date, weeks = 8): { weekStart: string; count: number }[] {
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const starts: string[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(monday);
    d.setDate(d.getDate() - i * 7);
    starts.push(isoDate(d));
  }
  const counts = starts.map((weekStart) => ({ weekStart, count: 0 }));
  for (const j of jobs) {
    if (!j.appliedAt) continue;
    const offset = daysBetween(starts[0], j.appliedAt);
    const idx = Math.floor(offset / 7);
    if (offset >= 0 && idx < weeks) counts[idx].count++;
  }
  return counts;
}

/* ---------------- import / export ---------------- */

export const EXPORT_VERSION = 1;

export function exportJson(jobs: Job[]): string {
  return JSON.stringify({ app: "job-tracker-kanban", version: EXPORT_VERSION, exportedAt: new Date().toISOString(), jobs }, null, 2);
}

const str = (v: unknown, max = 2000): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined;
const date = (v: unknown): string | undefined =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
const iso = (v: unknown): string | undefined =>
  typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined;
const isStage = (v: unknown): v is Stage => typeof v === "string" && (STAGE_IDS as string[]).includes(v);
const isPriority = (v: unknown): v is Priority => v === "low" || v === "medium" || v === "high";

/** Accept a single record of unknown shape; return a clean Job or null when it lacks company/role. */
export function sanitizeJob(raw: unknown, now: Date): Job | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const company = str(r.company, 200);
  const role = str(r.role ?? r.title, 200);
  if (!company || !role) return null;
  const stamp = now.toISOString();
  const stage = isStage(r.stage) ? r.stage : "wishlist";
  const createdAt = iso(r.createdAt) ?? stamp;
  const history = Array.isArray(r.history)
    ? r.history.flatMap((h) => {
        const e = h as Record<string, unknown>;
        const at = iso(e?.at);
        return isStage(e?.stage) && at ? [{ stage: e.stage, at }] : [];
      })
    : [];
  const url = str(r.url, 2000);
  return {
    id: str(r.id, 100) ?? newId(),
    company,
    role,
    stage,
    order: num(r.order) ?? 0,
    url: url && /^https?:\/\//i.test(url) ? url : undefined,
    location: str(r.location, 200),
    remote: r.remote === true,
    salaryMin: num(r.salaryMin),
    salaryMax: num(r.salaryMax),
    contactName: str(r.contactName, 200),
    contactEmail: str(r.contactEmail, 200),
    priority: isPriority(r.priority) ? r.priority : "medium",
    tags: Array.isArray(r.tags) ? [...new Set(r.tags.flatMap((t) => (str(t, 40) ? [str(t, 40)!.toLowerCase()] : [])))].slice(0, 20) : [],
    appliedAt: date(r.appliedAt),
    followUpAt: date(r.followUpAt),
    notes: str(r.notes, 10_000),
    createdAt,
    updatedAt: iso(r.updatedAt) ?? createdAt,
    history: history.length ? history : [{ stage, at: createdAt }],
  };
}

export type ImportResult = { ok: true; jobs: Job[]; skipped: number } | { ok: false; error: string };

export function parseImport(text: string, now: Date): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file isn't valid JSON." };
  }
  const list = Array.isArray(data) ? data : (data as { jobs?: unknown })?.jobs;
  if (!Array.isArray(list)) return { ok: false, error: "No jobs found. Expected an exported Job Tracker file." };
  const jobs: Job[] = [];
  const ids = new Set<string>();
  let skipped = 0;
  for (const raw of list) {
    const j = sanitizeJob(raw, now);
    if (!j) { skipped++; continue; }
    if (ids.has(j.id)) j.id = newId();
    ids.add(j.id);
    jobs.push(j);
  }
  if (!jobs.length) return { ok: false, error: "No valid jobs in that file (each needs a company and role)." };
  return { ok: true, jobs, skipped };
}

/** Merge imported jobs into existing ones; imported records win on matching id. */
export function mergeJobs(existing: Job[], incoming: Job[]): Job[] {
  const byId = new Map(existing.map((j) => [j.id, j]));
  for (const j of incoming) byId.set(j.id, j);
  return [...byId.values()];
}
