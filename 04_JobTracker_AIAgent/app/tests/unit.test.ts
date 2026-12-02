import { describe, expect, it } from "vitest";
import { canonicalUrl, normalizeCompany, normalizeTitle, urlHash } from "@/domain/normalize";
import { findDuplicates, trigramSimilarity } from "@/domain/dedupe";
import { evaluateRules, type AppSnapshot } from "@/domain/rules";
import { attentionScore, rankAttention } from "@/domain/attention";
import { hashPayload } from "@/domain/suggestions";
import { isPublicAddress, htmlToText } from "@/ai/fetchPage";

const DAY = 86_400_000;
const now = new Date("2026-12-02T12:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);
const settings = { follow_up_days: 7, stale_days: 21, ghost_days: 14 };

const app = (o: Partial<AppSnapshot> = {}): AppSnapshot => ({
  id: "a1", company: "Acme", title: "Data Analyst", status: "applied",
  applied_at: daysAgo(3), deadline_at: null, last_activity_at: daysAgo(3),
  last_inbound_at: null, last_outbound_at: null, last_outbound_id: null,
  outbound_since_applied: 0, contact_count: 1, ...o,
});

describe("normalize", () => {
  it("drops legal suffixes and punctuation from company names", () => {
    expect(normalizeCompany("Acme, Inc.")).toBe("acme");
    expect(normalizeCompany("ACME GmbH")).toBe("acme");
    expect(normalizeCompany("Procter & Gamble Co")).toBe("procter and gamble");
    expect(normalizeCompany("Ltd")).toBe("ltd"); // never empties a name
  });
  it("expands seniority abbreviations in titles", () => {
    expect(normalizeTitle("Sr. Data Analyst (Remote)")).toBe("senior data analyst");
  });
  it("canonicalises job URLs (tracking params, www, trailing slash)", () => {
    expect(canonicalUrl("https://www.Example.com/jobs/123/?utm_source=x&b=2&a=1#top"))
      .toBe("example.com/jobs/123?a=1&b=2");
    expect(urlHash("https://example.com/jobs/123?gh_src=abc")).toBe(urlHash("http://www.example.com/jobs/123/"));
    expect(canonicalUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("dedupe", () => {
  const candidates = [
    { id: "1", company: "Acme Inc", title: "Senior Data Analyst", status: "applied", source_url_hash: null, created_at: now },
    { id: "2", company: "Acme", title: "Office Manager", status: "saved", source_url_hash: null, created_at: now },
    { id: "3", company: "Globex", title: "Data Analyst", status: "saved", source_url_hash: urlHash("https://g.com/j/1"), created_at: now },
  ];
  it("flags similar titles at the same company only", () => {
    const d = findDuplicates({ company: "ACME", title: "Sr Data Analyst" }, candidates);
    expect(d.map((x) => x.id)).toEqual(["1"]);
    expect(d[0].reason).toBe("similar_title");
  });
  it("flags identical posting URLs regardless of company spelling", () => {
    const d = findDuplicates({ company: "Globex Corporation", title: "Analyst", source_url: "https://g.com/j/1?utm_medium=x" }, candidates);
    expect(d[0]).toMatchObject({ id: "3", reason: "same_url", score: 1 });
  });
  it("trigram similarity is symmetric and bounded", () => {
    expect(trigramSimilarity("data analyst", "data analyst")).toBe(1);
    expect(trigramSimilarity("a b", "x y")).toBe(0);
    expect(trigramSimilarity("senior data analyst", "data analyst")).toBeCloseTo(trigramSimilarity("data analyst", "senior data analyst"));
  });
});

describe("rules", () => {
  const run = (apps: AppSnapshot[], events = []) => evaluateRules(apps, events, settings, now);

  it("no follow-up before the configured period", () => {
    expect(run([app({ applied_at: daysAgo(6) })]).tasks).toEqual([]);
  });
  it("first follow-up after N days without a reply", () => {
    const { tasks } = run([app({ applied_at: daysAgo(8), last_activity_at: daysAgo(8) })]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ kind: "follow_up", rule_key: "follow_up:a1:1" });
  });
  it("no follow-up once a reply is recorded", () => {
    expect(run([app({ applied_at: daysAgo(10), last_inbound_at: daysAgo(2) })]).tasks).toEqual([]);
  });
  it("second follow-up 7 days after the first, then a Ghosted *suggestion* (never a status change)", () => {
    const second = run([app({ applied_at: daysAgo(20), last_outbound_at: daysAgo(8), last_outbound_id: "c1", outbound_since_applied: 1, last_activity_at: daysAgo(8) })]);
    expect(second.tasks[0].rule_key).toBe("follow_up:a1:2");
    const ghost = run([app({ applied_at: daysAgo(40), last_outbound_at: daysAgo(15), last_outbound_id: "c2", outbound_since_applied: 2, last_activity_at: daysAgo(15) })]);
    expect(ghost.suggestions).toEqual([expect.objectContaining({
      type: "status_change", payload: { to_status: "ghosted", from_status: "applied" },
      evidence: [{ kind: "communication", id: "c2" }],
    })]);
  });
  it("deadline within 48h for saved jobs only", () => {
    const soon = new Date(now.getTime() + 30 * 3600_000);
    expect(run([app({ status: "saved", applied_at: null, deadline_at: soon })]).tasks[0].kind).toBe("deadline");
    expect(run([app({ status: "saved", applied_at: null, deadline_at: new Date(now.getTime() + 5 * DAY) })]).tasks).toEqual([]);
  });
  it("stale after stale_days, and the key re-arms after new activity", () => {
    const a = run([app({ status: "interviewing", last_activity_at: daysAgo(22) })]).tasks.find((t) => t.kind === "stale");
    expect(a?.rule_key).toBe(`stale:a1:${daysAgo(22).toISOString().slice(0, 10)}`);
  });
  it("missing applied date and missing contact", () => {
    const { tasks } = run([app({ status: "interviewing", applied_at: null, contact_count: 0, last_activity_at: daysAgo(1) })]);
    expect(tasks.map((t) => t.rule_key).sort()).toEqual(["missing:a1:applied_at", "missing:a1:contact"]);
  });
  it("closed applications produce nothing", () => {
    expect(run([app({ status: "rejected", applied_at: daysAgo(30), last_activity_at: daysAgo(30) })])).toEqual({ tasks: [], suggestions: [] });
  });
  it("interview in the next 24h, flagged when unconfirmed", () => {
    const e = { id: "e1", application_id: "a1", company: "Acme", title: "DA", type: "interview" as const, starts_at: new Date(now.getTime() + 5 * 3600_000), confirmed: false };
    const t = evaluateRules([], [e], settings, now).tasks[0];
    expect(t.kind).toBe("event");
    expect(t.reason).toMatch(/not marked as confirmed/);
  });
});

describe("attention ranking", () => {
  it("orders by kind weight, then overdue bonus", () => {
    const ranked = rankAttention([
      { id: "m", kind: "missing_info", due_at: now },
      { id: "f", kind: "follow_up", due_at: daysAgo(5) },
      { id: "e", kind: "event", due_at: new Date(now.getTime() + 3600_000) },
      { id: "s", kind: "stale", due_at: daysAgo(30) },
    ], now);
    expect(ranked.map((r) => r.id)).toEqual(["e", "f", "s", "m"]);
    expect(attentionScore({ kind: "stale", due_at: daysAgo(100) }, now)).toBe(60); // bonus capped at 20
  });
});

describe("suggestion payload hash", () => {
  it("is independent of key order", () => {
    expect(hashPayload({ a: 1, b: { c: 2, d: 3 } })).toBe(hashPayload({ b: { d: 3, c: 2 }, a: 1 }));
    expect(hashPayload({ a: 1 })).not.toBe(hashPayload({ a: 2 }));
  });
});

describe("URL fetch safety", () => {
  it("blocks private, loopback, link-local and metadata addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    expect(isPublicAddress("93.184.216.34")).toBe(true);
    expect(isPublicAddress("2606:2800:220:1::1")).toBe(true);
  });
  it("extracts text and JobPosting JSON-LD from HTML", () => {
    const html = `<html><head><script type="application/ld+json">{"@type":"JobPosting","title":"QA Engineer"}</script>
      <style>.x{}</style></head><body><nav>menu</nav><h1>QA Engineer</h1><p>Test things &amp; ship.</p></body></html>`;
    const { text, structured } = htmlToText(html);
    expect(structured).toContain("QA Engineer");
    expect(text).toContain("Test things & ship.");
    expect(text).not.toContain("menu");
  });
});
