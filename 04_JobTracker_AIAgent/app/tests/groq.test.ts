import type Groq from "groq-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { extractJob, type JobExtraction } from "@/ai/extract";
import { modelFor, provider, setGroqClient, toStrictJsonSchema } from "@/ai/llm";

const now = new Date("2026-12-02T12:00:00Z");
const POSTING = `Acme Analytics is hiring a Senior Data Analyst in Berlin (hybrid).
Salary: €65,000 – €80,000 per year. Apply by 20 December 2026. Requirements: SQL, Python.`;

const good: JobExtraction = {
  is_job_posting: true, company: "Acme Analytics", title: "Senior Data Analyst", location: "Berlin",
  remote_type: "hybrid", salary_min: 65000, salary_max: 80000, salary_currency: "EUR", salary_period: "year",
  salary_quote: "€65,000 – €80,000 per year", deadline: "2026-12-20", deadline_quote: "Apply by 20 December 2026",
  application_url: null, seniority: "senior", skills_required: ["SQL", "Python"], skills_nice: [],
  summary: "Analyse data.", confidence: { company: 0.9, title: 0.9, location: 0.9, remote_type: 0.9, seniority: 0.9 },
};

function fakeGroq(result: unknown) {
  const create = vi.fn(typeof result === "function"
    ? (result as () => Promise<unknown>)
    : async () => ({ model: "openai/gpt-oss-120b", choices: [{ finish_reason: "stop", message: { content: result } }] }));
  setGroqClient({ chat: { completions: { create } } } as unknown as Groq);
  return create;
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GROQ_API_KEY", "gsk_test");
  vi.stubEnv("LLM_PROVIDER", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  setGroqClient(null);
});

describe("provider selection", () => {
  it("uses Groq when only a Groq key is configured, and honours LLM_PROVIDER", () => {
    expect(provider()).toBe("groq");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-x");
    expect(provider()).toBe("anthropic");
    vi.stubEnv("LLM_PROVIDER", "groq");
    expect(provider()).toBe("groq");
  });
  it("model defaults and per-pipeline overrides", () => {
    expect(modelFor("extract", "groq")).toBe("openai/gpt-oss-120b");
    vi.stubEnv("GROQ_MODEL_EXTRACT", "openai/gpt-oss-20b");
    expect(modelFor("extract", "groq")).toBe("openai/gpt-oss-20b");
    expect(modelFor("draft", "groq")).toBe("openai/gpt-oss-120b");
  });
});

describe("strict JSON schema conversion", () => {
  it("requires every property and forbids extras at every level", () => {
    const s = toStrictJsonSchema(z.object({ a: z.string().nullable(), b: z.object({ c: z.number().optional() }) }));
    expect(s).toMatchObject({ required: ["a", "b"], additionalProperties: false });
    expect((s.properties as Record<string, Record<string, unknown>>).b).toMatchObject({ required: ["c"], additionalProperties: false });
    expect(s.$schema).toBeUndefined();
  });
});

describe("extraction via Groq", () => {
  it("sends a strict json_schema request and returns the same grounded fields", async () => {
    const create = fakeGroq(JSON.stringify(good));
    const r = await extractJob({ text: POSTING }, now);
    expect(r.fields).toMatchObject({ company: "Acme Analytics", salary_min: 65000, deadline_at: "2026-12-20T23:59:00.000Z" });
    expect(r.meta.model).toBe("openai/gpt-oss-120b");
    const req = (create.mock.calls as unknown as [Record<string, any>][])[0][0]; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(req.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "job_extraction", strict: true } });
    expect(req.messages[1].content).toContain("<job_posting");
    expect(req.reasoning_effort).toBe("low");
  });
  it("applies the same hallucination guard as Claude", async () => {
    fakeGroq(JSON.stringify({ ...good, salary_min: 1_000_000, salary_max: 1_000_000, salary_quote: "made up" }));
    const r = await extractJob({ text: POSTING }, now);
    expect(r.fields.salary_min).toBeNull();
    expect(r.warnings[0]).toMatch(/Salary removed/);
  });
  it("rejects malformed or off-schema output", async () => {
    fakeGroq("not json");
    await expect(extractJob({ text: POSTING }, now)).rejects.toMatchObject({ code: "ai_bad_output" });
    fakeGroq(JSON.stringify({ company: "Acme" }));
    await expect(extractJob({ text: POSTING }, now)).rejects.toMatchObject({ code: "ai_bad_output" });
  });
  it("maps API errors to clear messages", async () => {
    fakeGroq(async () => { throw Object.assign(new Error("bad key"), { status: 401 }); });
    await expect(extractJob({ text: POSTING }, now)).rejects.toMatchObject({ code: "ai_unavailable" });
    fakeGroq(async () => { throw Object.assign(new Error("slow down"), { status: 429 }); });
    await expect(extractJob({ text: POSTING }, now)).rejects.toMatchObject({ code: "ai_busy" });
  });
  it("explains a missing key", async () => {
    vi.stubEnv("LLM_PROVIDER", "groq");
    vi.stubEnv("GROQ_API_KEY", "");
    await expect(extractJob({ text: POSTING }, now)).rejects.toMatchObject({ code: "ai_unavailable" });
  });
});
