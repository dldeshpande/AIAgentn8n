import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import Groq from "groq-sdk";
import { z } from "zod";
import { AppError } from "@/lib/db";

/**
 * The only place that talks to an LLM provider. Pipelines call `structuredCompletion()` with a
 * Zod schema and never see provider details, so the provider can be switched in config.
 *
 *   LLM_PROVIDER=anthropic  → Claude API (default)
 *   LLM_PROVIDER=groq       → Groq (OpenAI-compatible chat completions, strict JSON schema)
 * If LLM_PROVIDER is unset, Groq is used when only GROQ_API_KEY is configured.
 *
 * Whatever the provider, the result is re-validated against the same Zod schema here, and the
 * pipelines apply the same grounding checks afterwards — safety never depends on the provider.
 */

export type Pipeline = "extract" | "draft";
export type Provider = "anthropic" | "groq";

export function provider(): Provider {
  const p = process.env.LLM_PROVIDER?.toLowerCase();
  if (p === "groq" || p === "anthropic") return p;
  return process.env.GROQ_API_KEY && !process.env.ANTHROPIC_API_KEY ? "groq" : "anthropic";
}

export function modelFor(pipeline: Pipeline, p: Provider = provider()): string {
  const env = process.env;
  if (p === "groq") {
    return (pipeline === "extract" ? env.GROQ_MODEL_EXTRACT : env.GROQ_MODEL_DRAFT) ?? env.GROQ_MODEL ?? "openai/gpt-oss-120b";
  }
  return (pipeline === "extract" ? env.PATHWISE_MODEL_EXTRACT : env.PATHWISE_MODEL_DRAFT) ?? env.PATHWISE_MODEL ?? "claude-opus-5-5";
}

/** Server-side refusal fallback for Claude (re-runs a declined request on a fallback model). */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

let anthropicClient: Anthropic | null = null;
let groqClient: Groq | null = null;

export function llm(): Anthropic {
  anthropicClient ??= new Anthropic();
  return anthropicClient;
}

function groq(): Groq {
  if (!groqClient) {
    if (!process.env.GROQ_API_KEY) {
      throw new AppError(503, "ai_unavailable", "The AI assistant is not configured on this server (GROQ_API_KEY is missing).");
    }
    groqClient = new Groq();
  }
  return groqClient;
}

/** Test hooks: inject fake clients (or reset with null). */
export function setLlmClient(c: Anthropic | null) {
  anthropicClient = c;
}
export function setGroqClient(c: Groq | null) {
  groqClient = c;
}

export interface StructuredRequest<S extends z.ZodType> {
  pipeline: Pipeline;
  system: string;
  user: string;
  schema: S;
  schemaName: string;
}

export interface StructuredResult<T> {
  output: T;
  model: string;
  provider: Provider;
}

const DECLINED = () => new AppError(422, "ai_declined", "The assistant couldn't process this. Enter the details manually.");
const BAD_OUTPUT = () => new AppError(502, "ai_bad_output", "The assistant returned an unreadable result. Enter the details manually.");

export async function structuredCompletion<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.output<S>>> {
  const p = provider();
  try {
    return p === "groq" ? await viaGroq(req) : await viaAnthropic(req);
  } catch (err) {
    throw toAppError(err);
  }
}

async function viaAnthropic<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.output<S>>> {
  const response = await llm().beta.messages.parse({
    model: modelFor(req.pipeline, "anthropic"),
    max_tokens: 16000,
    betas: [FALLBACK_BETA],
    fallbacks: "default",
    output_config: { effort: "low", format: betaZodOutputFormat(req.schema) },
    system: req.system,
    messages: [{ role: "user", content: req.user }],
  });
  if (response.stop_reason === "refusal") throw DECLINED();
  const parsed = req.schema.safeParse(response.parsed_output);
  if (!parsed.success) throw BAD_OUTPUT();
  return { output: parsed.data, model: response.model, provider: "anthropic" };
}

async function viaGroq<S extends z.ZodType>(req: StructuredRequest<S>): Promise<StructuredResult<z.output<S>>> {
  const strict = process.env.GROQ_STRICT !== "false";
  const model = modelFor(req.pipeline, "groq");
  const completion = await groq().chat.completions.create({
    model,
    temperature: 0,
    max_completion_tokens: 8000,
    ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" as const } : {}),
    response_format: {
      type: "json_schema",
      json_schema: { name: req.schemaName, schema: toStrictJsonSchema(req.schema), strict },
    },
    messages: [
      { role: "system", content: req.system },
      { role: "user", content: req.user },
    ],
  });
  const choice = completion.choices[0];
  const content = choice?.message?.content;
  if (!content) throw BAD_OUTPUT();
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw BAD_OUTPUT();
  }
  const parsed = req.schema.safeParse(json);
  if (!parsed.success) throw BAD_OUTPUT();
  return { output: parsed.data, model: completion.model ?? model, provider: "groq" };
}

/**
 * Zod → JSON Schema in the shape strict structured-output modes expect: every object lists all
 * its properties as required and forbids extra ones (optional values are expressed as nullable).
 */
export function toStrictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  delete json.$schema;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if (n.type === "object" && n.properties && typeof n.properties === "object") {
      n.required = Object.keys(n.properties);
      n.additionalProperties = false;
    }
    Object.values(n).forEach(walk);
  };
  walk(json);
  return json;
}

/** Maps provider/API failures to user-facing errors; the core app keeps working without AI. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const status = (err as { status?: unknown })?.status;
  if (typeof status === "number") {
    if (status === 401 || status === 403) {
      return new AppError(503, "ai_unavailable", "The AI assistant is not configured correctly (the API key was rejected).");
    }
    if (status === 429) return new AppError(429, "ai_busy", "The AI assistant is busy or over its rate limit. Try again in a minute.");
    if (status >= 500) return new AppError(503, "ai_unavailable", "The AI assistant is temporarily unavailable.");
    return new AppError(502, "ai_error", "The AI assistant returned an error.");
  }
  if (err instanceof Anthropic.APIConnectionError || err instanceof Groq.APIConnectionError) {
    return new AppError(503, "ai_unavailable", "The AI assistant is temporarily unavailable.");
  }
  if (err instanceof Error && /api key|apiKey|credentials/i.test(err.message)) {
    return new AppError(503, "ai_unavailable", "The AI assistant is not configured on this server.");
  }
  return new AppError(500, "ai_error", "Unexpected error from the AI assistant.");
}
