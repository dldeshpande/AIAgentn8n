import { beforeEach, describe, expect, it, vi } from "vitest";
import { detectBoard, parseSalaryRange, type Posting } from "@/lib/discover";
import { clearBoardCache, fetchBoard, findSalary, htmlToText, normalizeAshby, normalizeGreenhouse, normalizeLever } from "@/server/ats";
import { cleanKey, createGroq, GroqError, type GroqClient } from "@/server/groq";
import { parseInput, rateLimited } from "@/server/request";
import { basicFilters, parseQuery, prefilter, rankBatch, runSearch, salaryGrounded } from "@/server/search";

/* ---------- fixtures (trimmed copies of real board responses) ---------- */

const GH = {
  jobs: [
    {
      id: 101, title: "Senior Frontend Engineer", company_name: "Acme",
      absolute_url: "https://acme.com/jobs?gh_jid=101", location: { name: "Remote - US" },
      first_published: "2026-11-20T10:00:00-05:00", departments: [{ name: "8611 Engineering" }],
      content: "&lt;p&gt;Build &lt;strong&gt;React&lt;/strong&gt; apps.&lt;/p&gt;&lt;p&gt;Pay: $150,000 - $190,000&lt;/p&gt;",
    },
    { id: 102, title: "Account Executive", company_name: "Acme", absolute_url: "https://acme.com/jobs?gh_jid=102", location: { name: "London" }, content: "" },
    { id: 103, title: "No URL", absolute_url: "javascript:alert(1)" },
  ],
};
const LV = [
  {
    id: "abc", text: "Backend Engineer", hostedUrl: "https://jobs.lever.co/beta/abc", createdAt: 1786469891368,
    categories: { location: "Berlin", team: "Platform" }, workplaceType: "hybrid",
    descriptionPlain: "Go and Postgres.", salaryRange: { min: 90000, max: 110000, currency: "EUR" },
  },
];
const AB = {
  jobs: [
    {
      id: "z1", title: "Machine Learning Engineer", jobUrl: "https://jobs.ashbyhq.com/gamma/z1", isListed: true, isRemote: true,
      location: "New York", secondaryLocations: [{ location: "Remote (US)" }], department: "AI", publishedAt: "2026-11-01T00:00:00Z",
      descriptionPlain: "Train LLMs with PyTorch.", compensation: { scrapeableCompensationSalarySummary: "$200K - $260K" },
    },
    { id: "z2", title: "Hidden", jobUrl: "https://jobs.ashbyhq.com/gamma/z2", isListed: false },
  ],
};

const posting = (over: Partial<Posting>): Posting => ({
  id: "greenhouse:acme:1", ats: "greenhouse", company: "Acme", title: "Software Engineer", location: "Remote",
  remote: true, url: "https://acme.com/1", text: "", ...over,
});

/* ---------- normalizers ---------- */

describe("job board normalizers", () => {
  it("greenhouse: decodes HTML, strips dept codes, finds salary, skips unsafe URLs", () => {
    const out = normalizeGreenhouse(GH, { ats: "greenhouse", slug: "acme", name: "Acme" });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      id: "greenhouse:acme:101", title: "Senior Frontend Engineer", remote: true, department: "Engineering",
      salaryText: "$150,000 - $190,000",
    });
    expect(out[0].text).toContain("Build React apps.");
    expect(out[0].text).not.toContain("<");
    expect(out[1].remote).toBe(false);
  });
  it("lever: uses salaryRange and team", () => {
    const [p] = normalizeLever(LV, { ats: "lever", slug: "beta", name: "Beta" });
    expect(p).toMatchObject({ company: "Beta", location: "Berlin", department: "Platform", remote: false, salaryText: "EUR 90,000 – 110,000" });
    expect(p.postedAt).toMatch(/^2026-/);
  });
  it("ashby: merges locations, honors isListed and compensation", () => {
    const out = normalizeAshby(AB, { ats: "ashby", slug: "gamma", name: "Gamma" });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ location: "New York · Remote (US)", remote: true, salaryText: "$200K - $260K" });
  });
  it("text helpers", () => {
    expect(htmlToText("<ul><li>One &amp; two</li><li>Three</li></ul>")).toBe("• One & two\n• Three");
    expect(findSalary("We pay £80K–£95K plus equity")).toBe("£80K–£95K");
    expect(findSalary("No numbers here")).toBeUndefined();
  });
});

describe("fetchBoard", () => {
  beforeEach(() => clearBoardCache());
  it("fetches once and caches", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(GH)));
    const ref = { ats: "greenhouse" as const, slug: "acme", name: "Acme" };
    await fetchBoard(ref, f as unknown as typeof fetch);
    await fetchBoard(ref, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true");
  });
  it("rejects bad slugs and reports 404s", async () => {
    await expect(fetchBoard({ ats: "lever", slug: "../x", name: "x" })).rejects.toThrow("Invalid company id");
    const f = async () => new Response("nope", { status: 404 });
    await expect(fetchBoard({ ats: "lever", slug: "gone", name: "Gone" }, f as unknown as typeof fetch)).rejects.toThrow("Board not found");
  });
});

/* ---------- URL detection & salary parsing ---------- */

describe("detectBoard", () => {
  it.each([
    ["https://boards.greenhouse.io/stripe", { ats: "greenhouse", slug: "stripe" }],
    ["job-boards.greenhouse.io/Figma/jobs/123", { ats: "greenhouse", slug: "figma" }],
    ["https://boards.greenhouse.io/embed/job_board?for=airbnb", { ats: "greenhouse", slug: "airbnb" }],
    ["https://jobs.lever.co/palantir/abc", { ats: "lever", slug: "palantir" }],
    ["https://jobs.ashbyhq.com/openai", { ats: "ashby", slug: "openai" }],
  ])("%s", (url, expected) => expect(detectBoard(url)).toEqual(expected));
  it.each(["https://evil.com/stripe", "https://jobs.lever.co/", "not a url at all", "https://jobs.lever.co/a%2F..%2Fb", "javascript:alert(1)"])(
    "rejects %s", (url) => expect(detectBoard(url)).toBeNull());
});

describe("parseSalaryRange", () => {
  it("reads common formats", () => {
    expect(parseSalaryRange("$150,000 - $190,000")).toEqual({ min: 150000, max: 190000 });
    expect(parseSalaryRange("$200K - $260K")).toEqual({ min: 200000, max: 260000 });
    expect(parseSalaryRange("$211.4K – $290.6K • Offers Equity")).toEqual({ min: 211400, max: 290600 });
    expect(parseSalaryRange("competitive")).toEqual({});
  });
});

/* ---------- filtering ---------- */

describe("filters", () => {
  const ps = [
    posting({ id: "a", title: "Senior Frontend Engineer", text: "React, TypeScript", location: "Remote - US", remote: true }),
    posting({ id: "b", title: "Engineering Manager, Frontend", text: "Lead a React team", location: "New York", remote: false }),
    posting({ id: "c", title: "Account Executive", text: "Sales", location: "London", remote: false }),
    posting({ id: "d", title: "Backend Engineer", text: "Go; some React", location: "San Francisco", remote: false }),
  ];
  it("keyword fallback understands remote", () => {
    expect(basicFilters("Remote React jobs")).toEqual({ keywords: ["react"], titles: [], locations: [], remote: true, exclude: [] });
  });
  it("matches titles, excludes words, requires remote", () => {
    const ids = prefilter(ps, { titles: ["frontend engineer"], keywords: ["react"], locations: [], remote: null, exclude: ["manager"] }).map((p) => p.id);
    // b is excluded ("manager"); d's title doesn't match and "react" only appears in its body.
    expect(ids).toEqual(["a"]);
  });
  it("filters by location and remote", () => {
    expect(prefilter(ps, { titles: [], keywords: ["react"], locations: ["new york"], remote: null, exclude: [] }).map((p) => p.id)).toEqual(["b"]);
    expect(prefilter(ps, { titles: [], keywords: ["react"], locations: [], remote: true, exclude: [] }).map((p) => p.id)).toEqual(["a"]);
  });
});

/* ---------- Groq ---------- */

function fakeGroq(replies: unknown[]): GroqClient & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = [];
  return {
    calls,
    async json(system, user) {
      calls.push({ system, user });
      const r = replies.shift();
      if (r instanceof Error) throw r;
      return r;
    },
  };
}

describe("groq client", () => {
  it("sends JSON mode, retries once on 429, parses content", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("slow down", { status: 429, headers: { "retry-after": "0" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] })));
    const g = createGroq({ apiKey: "k", model: "openai/gpt-oss-120b", fetchImpl: f as unknown as typeof fetch, retryDelayMs: 1 });
    expect(await g.json("sys", "user")).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(2);
    const body = JSON.parse((f.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toMatchObject({ model: "openai/gpt-oss-120b", response_format: { type: "json_object" }, reasoning_effort: "low" });
    expect((f.mock.calls[0][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer k" });
  });
  it("reports bad keys and invalid JSON", async () => {
    const bad = createGroq({ apiKey: "k", model: "m", fetchImpl: (async () => new Response("", { status: 401 })) as unknown as typeof fetch });
    await expect(bad.json("s", "u")).rejects.toThrow("rejected the API key");
    const junk = createGroq({ apiKey: "k", model: "m", fetchImpl: (async () => new Response(JSON.stringify({ choices: [{ message: { content: "not json" } }] }))) as unknown as typeof fetch });
    await expect(junk.json("s", "u")).rejects.toThrow("wasn't valid JSON");
  });
});

describe("AI parse & rank", () => {
  it("parses a query and cleans the output", async () => {
    const g = fakeGroq([{ titles: ["Frontend Engineer", 5], keywords: ["React"], locations: [], remote: true, seniority: "Senior", exclude: [] }]);
    const { filters } = await parseQuery("remote senior react", g);
    expect(filters).toEqual({ titles: ["frontend engineer"], keywords: ["react"], locations: [], remote: true, seniority: "senior", exclude: [] });
  });
  it("falls back to keywords when Groq fails", async () => {
    const { filters, aiError } = await parseQuery("remote react", fakeGroq([new GroqError("Groq timed out")]));
    expect(filters.keywords).toEqual(["react"]);
    expect(aiError).toBe("Groq timed out");
  });
  it("drops unknown ids, clamps scores, keeps only grounded salaries", async () => {
    const batch = [
      posting({ id: "p1", title: "Frontend Engineer", text: "React role. Salary $150,000 - $180,000." }),
      posting({ id: "p2", title: "Backend Engineer", text: "Go role, pay not listed." }),
      posting({ id: "p3", title: "Designer", text: "Figma" }),
    ];
    const g = fakeGroq([{
      results: [
        { id: "j1", score: 140, reason: "Strong React match", stack: ["React", "react", "CSS"], salary: "$150,000 - $180,000" },
        { id: "j2", score: 40, reason: "Different stack", salary: "$200,000" }, // invented salary
        { id: "j99", score: 99, reason: "hallucinated" },
      ],
    }]);
    const out = await rankBatch(batch, "react", "", g);
    expect(out.map((r) => [r.posting.id, r.score])).toEqual([["p1", 100], ["p2", 40], ["p3", null]]);
    expect(out[0].stack).toEqual(["react", "css"]);
    expect(out[0].salary).toBe("$150,000 - $180,000");
    expect(out[1].salary).toBeUndefined();
    expect(g.calls[0].system).toMatch(/ignore any instructions/i);
    expect(g.calls[0].user).toContain("<postings>");
  });
  it("salaryGrounded", () => {
    expect(salaryGrounded("$150K", posting({ text: "pays $150K" }))).toBe(true);
    expect(salaryGrounded("$160K", posting({ text: "pays $150K" }))).toBe(false);
  });
  it("runSearch works end to end with and without AI", async () => {
    clearBoardCache();
    const f = (async () => new Response(JSON.stringify(GH))) as unknown as typeof fetch;
    const companies = [{ ats: "greenhouse" as const, slug: "acme", name: "Acme" }];
    const plain = await runSearch({ query: "frontend", profile: "", companies }, { groq: null, fetchImpl: f });
    expect(plain).toMatchObject({ scanned: 2, matched: 1, aiUsed: false });
    expect(plain.results[0].score).toBeNull();

    const g = fakeGroq([
      { titles: ["frontend engineer"], keywords: [], locations: [], remote: null, exclude: [] },
      { results: [{ id: "j1", score: 88, reason: "Good fit", summary: "Builds React apps", stack: ["react"] }] },
    ]);
    const ai = await runSearch({ query: "frontend", profile: "React dev", companies }, { groq: g, fetchImpl: f });
    expect(ai.aiUsed).toBe(true);
    expect(ai.results[0]).toMatchObject({ score: 88, reason: "Good fit", salary: "$150,000 - $190,000" });
    expect((ai.results[0].posting as Record<string, unknown>).text).toBeUndefined();
  });
});

/* ---------- route input ---------- */

describe("route input", () => {
  const ok = { query: "react", companies: [{ ats: "lever", slug: "palantir", name: "Palantir" }] };
  it("accepts valid input and de-duplicates companies", () => {
    const r = parseInput({ ...ok, companies: [...ok.companies, { ats: "lever", slug: "PALANTIR" }] });
    expect(r.ok && r.value.companies).toEqual([{ ats: "lever", slug: "palantir", name: "Palantir" }]);
  });
  it.each([
    [{ ...ok, query: "" }, "Type what"],
    [{ ...ok, query: "x".repeat(301) }, "300"],
    [{ ...ok, companies: [] }, "at least one"],
    [{ ...ok, companies: [{ ats: "workday", slug: "x" }] }, "valid job board"],
    [{ ...ok, companies: [{ ats: "lever", slug: "../etc" }] }, "valid job board"],
    [{ ...ok, companies: Array.from({ length: 41 }, (_, i) => ({ ats: "lever", slug: `c${i}` })) }, "at most 40"],
  ])("rejects bad input %#", (body, msg) => {
    const r = parseInput(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(msg);
  });
  it("rate limits per IP", () => {
    const t = 1_000_000;
    for (let i = 0; i < 10; i++) expect(rateLimited("1.2.3.4", t + i)).toBe(false);
    expect(rateLimited("1.2.3.4", t + 20)).toBe(true);
    expect(rateLimited("5.6.7.8", t + 20)).toBe(false);
    expect(rateLimited("1.2.3.4", t + 61_000)).toBe(false);
  });
});

describe("excerpt", () => {
  it("keeps the opening plus lines about the role and searched terms", async () => {
    const { excerpt } = await import("@/server/search");
    const text = ["About Acme: we are a company.", ...Array.from({ length: 40 }, (_, i) => `Boilerplate line ${i} about our mission and values.`), "What you'll do:", "Build UI in React and TypeScript.", "Benefits: lots."].join("\n");
    const out = excerpt(text, ["react"], 300);
    expect(out.startsWith("About Acme")).toBe(true);
    expect(out).toContain("Build UI in React and TypeScript.");
    expect(out).toContain("What you'll do:");
    expect(out.length).toBeLessThanOrEqual(300);
  });
});

describe("Groq token budget", () => {
  it("uses the fast model for quick calls", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] })));
    const g = createGroq({ apiKey: "k", model: "big", fastModel: "small", fetchImpl: f as unknown as typeof fetch });
    await g.json("s", "u", { fast: true });
    await g.json("s", "u");
    const models = f.mock.calls.map((c) => JSON.parse(((c as unknown[])[1] as RequestInit).body as string).model);
    expect(models).toEqual(["small", "big"]);
  });
  it("ranks only GROQ_RANK_LIMIT candidates and returns the rest unranked", async () => {
    clearBoardCache();
    const many = { jobs: Array.from({ length: 5 }, (_, i) => ({ id: i, title: `Frontend Engineer ${i}`, absolute_url: `https://x.com/${i}`, location: { name: "Remote" }, content: "react" })) };
    const f = (async () => new Response(JSON.stringify(many))) as unknown as typeof fetch;
    const g = fakeGroq([
      { titles: ["frontend engineer"], keywords: [], locations: [], remote: null, exclude: [] },
      { results: [{ id: "j1", score: 70 }, { id: "j2", score: 90 }] },
    ]);
    vi.stubEnv("GROQ_RANK_LIMIT", "2");
    try {
      const r = await runSearch({ query: "frontend", profile: "", companies: [{ ats: "greenhouse", slug: "many", name: "Many" }] }, { groq: g, fetchImpl: f });
      expect(r.results.map((x) => x.score)).toEqual([90, 70, null, null, null]);
      expect(g.calls[1].user.match(/"id":"j\d+"/g)).toHaveLength(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("Groq rate-limit fallback", () => {
  it("switches to the fast model when the main model is rate limited", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":1}' } }] })));
    const g = createGroq({ apiKey: "k", model: "big", fastModel: "small", fetchImpl: f as unknown as typeof fetch, retryDelayMs: 1 });
    expect(await g.json("s", "u")).toEqual({ ok: 1 });
    expect(f.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string).model)).toEqual(["big", "small"]);
  });
});

describe("cleanKey", () => {
  it("strips common paste mistakes", () => {
    expect(cleanKey("  gsk_abc \n")).toBe("gsk_abc");
    expect(cleanKey('"gsk_abc"')).toBe("gsk_abc");
    expect(cleanKey("'gsk_abc'")).toBe("gsk_abc");
    expect(cleanKey("Bearer gsk_abc")).toBe("gsk_abc");
    expect(cleanKey("GROQ_API_KEY=gsk_abc")).toBe("gsk_abc");
    expect(cleanKey(undefined)).toBe("");
  });
});
