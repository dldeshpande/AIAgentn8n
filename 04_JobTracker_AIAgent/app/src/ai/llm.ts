import Anthropic from "@anthropic-ai/sdk";
import { AppError } from "@/lib/db";

/**
 * Single place that talks to the Claude API. Pipelines call `llm()` and never construct
 * clients themselves, so tests can inject a fake and models can be changed per pipeline.
 *
 * Model per pipeline is configurable; all default to Claude Opus 5.5. The blueprint suggests a
 * cheaper model for high-volume extraction — set PATHWISE_MODEL_EXTRACT to change it.
 */

export const MODELS = {
  extract: process.env.PATHWISE_MODEL_EXTRACT ?? process.env.PATHWISE_MODEL ?? "claude-opus-5-5",
  draft: process.env.PATHWISE_MODEL_DRAFT ?? process.env.PATHWISE_MODEL ?? "claude-opus-5-5",
  chat: process.env.PATHWISE_MODEL_CHAT ?? process.env.PATHWISE_MODEL ?? "claude-opus-5-5",
};

/** Server-side refusal fallback (routes a declined request to a fallback model in the same call). */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

let client: Anthropic | null = null;

export function llm(): Anthropic {
  client ??= new Anthropic();
  return client;
}

/** Test hook: inject a fake client (or reset with null). */
export function setLlmClient(c: Anthropic | null) {
  client = c;
}

/** Maps SDK/API failures to user-facing errors; the core app keeps working without AI. */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new AppError(503, "ai_unavailable", "The AI assistant is not configured on this server.");
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new AppError(429, "ai_busy", "The AI assistant is busy. Try again in a minute.");
  }
  if (err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.InternalServerError) {
    return new AppError(503, "ai_unavailable", "The AI assistant is temporarily unavailable.");
  }
  if (err instanceof Anthropic.APIError) {
    return new AppError(502, "ai_error", "The AI assistant returned an error.");
  }
  if (err instanceof Error && /api key|apiKey|credentials/i.test(err.message)) {
    return new AppError(503, "ai_unavailable", "The AI assistant is not configured on this server.");
  }
  return new AppError(500, "ai_error", "Unexpected error from the AI assistant.");
}
