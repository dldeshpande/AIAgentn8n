import { describe, expect, it } from "vitest";
import {
  computeStats, daysBetween, funnel, initials, matchesFilters, mergeJobs, moveJob, parseImport,
  reminders, sanitizeJob, sortJobs, weeklyApplications,
} from "@/lib/logic";
import { EMPTY_FILTERS, type Job } from "@/lib/types";

const NOW = new Date(2026, 11, 3, 12, 0, 0); // 3 Dec 2026, local

function job(over: Partial<Job> = {}): Job {
  const at = new Date(2026, 11, 1).toISOString();
  return {
    id: over.id ?? Math.random().toString(36).slice(2),
    company: "Acme", role: "Engineer", stage: "wishlist", order: 0, priority: "medium", tags: [],
    createdAt: at, updatedAt: at, history: [{ stage: over.stage ?? "wishlist", at }],
    ...over,
  };
}

describe("helpers", () => {
  it("initials and day math", () => {
    expect(initials("Open AI Labs")).toBe("OA");
    expect(initials("stripe")).toBe("ST");
    expect(daysBetween("2026-12-01", "2026-12-03")).toBe(2);
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2); // across DST
  });
});

describe("filter & sort", () => {
  const jobs = [
    job({ id: "a", company: "Zeta", role: "Frontend Dev", priority: "low", tags: ["react"], createdAt: "2026-11-01T00:00:00.000Z" }),
    job({ id: "b", company: "alpha", role: "Backend", priority: "high", remote: true, createdAt: "2026-11-05T00:00:00.000Z" }),
  ];
  it("searches across company, role and tags (all words)", () => {
    expect(jobs.filter((j) => matchesFilters(j, { ...EMPTY_FILTERS, query: "react zeta" }, NOW)).map((j) => j.id)).toEqual(["a"]);
    expect(jobs.filter((j) => matchesFilters(j, { ...EMPTY_FILTERS, query: "nope" }, NOW))).toHaveLength(0);
  });
  it("filters by priority, tag and remote", () => {
    expect(jobs.filter((j) => matchesFilters(j, { ...EMPTY_FILTERS, priority: "high" }, NOW)).map((j) => j.id)).toEqual(["b"]);
    expect(jobs.filter((j) => matchesFilters(j, { ...EMPTY_FILTERS, tag: "react" }, NOW)).map((j) => j.id)).toEqual(["a"]);
    expect(jobs.filter((j) => matchesFilters(j, { ...EMPTY_FILTERS, remoteOnly: true }, NOW)).map((j) => j.id)).toEqual(["b"]);
  });
  it("sorts", () => {
    expect(sortJobs(jobs, "newest").map((j) => j.id)).toEqual(["b", "a"]);
    expect(sortJobs(jobs, "company").map((j) => j.id)).toEqual(["b", "a"]);
    expect(sortJobs(jobs, "priority").map((j) => j.id)).toEqual(["b", "a"]);
    expect(sortJobs(jobs, "oldest").map((j) => j.id)).toEqual(["a", "b"]);
  });
});

describe("reminders", () => {
  it("flags overdue, today, soon and stale; ignores closed stages", () => {
    expect(reminders(job({ stage: "applied", followUpAt: "2026-12-01" }), NOW)).toContainEqual({ kind: "overdue", days: 2 });
    expect(reminders(job({ stage: "applied", followUpAt: "2026-12-03" }), NOW)).toContainEqual({ kind: "today" });
    expect(reminders(job({ stage: "applied", followUpAt: "2026-12-05" }), NOW)).toContainEqual({ kind: "soon", days: 2 });
    expect(reminders(job({ stage: "applied", followUpAt: "2026-12-20" }), NOW)).toEqual([]);
    expect(reminders(job({ stage: "applied", updatedAt: "2026-11-01T00:00:00.000Z" }), NOW)[0].kind).toBe("stale");
    expect(reminders(job({ stage: "offer", followUpAt: "2026-11-01", updatedAt: "2026-01-01T00:00:00.000Z" }), NOW)).toEqual([]);
  });
});

describe("moveJob", () => {
  it("changes stage, logs history, stamps appliedAt and reorders", () => {
    const jobs = [job({ id: "x" }), job({ id: "p", stage: "applied", order: 0 }), job({ id: "q", stage: "applied", order: 1 })];
    const out = moveJob(jobs, "x", "applied", 1, NOW);
    const x = out.find((j) => j.id === "x")!;
    expect(x.stage).toBe("applied");
    expect(x.history.at(-1)?.stage).toBe("applied");
    expect(x.appliedAt).toBe("2026-12-03");
    expect(sortJobs(out.filter((j) => j.stage === "applied"), "manual").map((j) => j.id)).toEqual(["p", "x", "q"]);
  });
  it("reorders within a column without logging history", () => {
    const jobs = [job({ id: "p", stage: "applied", order: 0 }), job({ id: "q", stage: "applied", order: 1 })];
    const out = moveJob(jobs, "q", "applied", 0, NOW);
    expect(sortJobs(out, "manual").map((j) => j.id)).toEqual(["q", "p"]);
    expect(out.find((j) => j.id === "q")!.history).toHaveLength(1);
  });
});

describe("stats", () => {
  it("computes rates from history, not just current stage", () => {
    const jobs = [
      job({ stage: "wishlist" }),
      job({ stage: "applied", appliedAt: "2026-11-20" }),
      job({ stage: "rejected", appliedAt: "2026-11-01", history: [
        { stage: "applied", at: "2026-11-01T10:00:00.000Z" },
        { stage: "interview", at: new Date(2026, 10, 11, 12).toISOString() },
        { stage: "rejected", at: "2026-11-20T10:00:00.000Z" },
      ] }),
      job({ stage: "offer", appliedAt: "2026-11-10" }),
    ];
    const s = computeStats(jobs, NOW);
    expect(s.total).toBe(4);
    expect(s.applied).toBe(3);
    expect(s.interviews).toBe(2);
    expect(s.offers).toBe(1);
    expect(s.interviewRate).toBeCloseTo(2 / 3);
    expect(s.responseRate).toBeCloseTo(2 / 3);
    expect(s.avgDaysToInterview).toBe(10);
    expect(funnel(jobs).interview).toBe(1);
  });
  it("buckets applications per week", () => {
    const w = weeklyApplications([job({ appliedAt: "2026-12-01" }), job({ appliedAt: "2026-11-24" }), job({ appliedAt: "2025-01-01" })], NOW, 8);
    expect(w).toHaveLength(8);
    expect(w.at(-1)).toEqual({ weekStart: "2026-11-30", count: 1 });
    expect(w.at(-2)!.count).toBe(1);
    expect(w.reduce((a, b) => a + b.count, 0)).toBe(2);
  });
});

describe("import", () => {
  it("rejects invalid JSON and files without jobs", () => {
    expect(parseImport("{nope", NOW).ok).toBe(false);
    expect(parseImport(JSON.stringify({ foo: 1 }), NOW).ok).toBe(false);
    expect(parseImport(JSON.stringify([{ company: "" }]), NOW).ok).toBe(false);
  });
  it("sanitizes records and skips invalid ones", () => {
    const r = parseImport(JSON.stringify({ jobs: [
      { company: "Acme", title: "Dev", stage: "bogus", priority: "urgent", url: "javascript:alert(1)", tags: ["A", "a", 5] },
      { role: "No company" },
    ] }), NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.skipped).toBe(1);
    expect(r.jobs[0]).toMatchObject({ company: "Acme", role: "Dev", stage: "wishlist", priority: "medium", url: undefined, tags: ["a"] });
  });
  it("de-duplicates ids and merges by id", () => {
    const r = parseImport(JSON.stringify([{ id: "1", company: "A", role: "R" }, { id: "1", company: "B", role: "R" }]), NOW);
    expect(r.ok && new Set(r.jobs.map((j) => j.id)).size).toBe(2);
    const existing = [sanitizeJob({ id: "1", company: "Old", role: "R" }, NOW)!];
    expect(mergeJobs(existing, [sanitizeJob({ id: "1", company: "New", role: "R" }, NOW)!])[0].company).toBe("New");
  });
});
