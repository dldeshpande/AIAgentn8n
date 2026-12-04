/** Minimal Groq client (OpenAI-compatible chat completions) with JSON output. */

const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
export const DEFAULT_MODEL = "openai/gpt-oss-120b";
/** Smaller model for quick tasks; on Groq each model has its own rate-limit budget. */
export const DEFAULT_FAST_MODEL = "openai/gpt-oss-20b";

export class GroqError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface GroqClient {
  json(system: string, user: string, opts?: { maxTokens?: number; fast?: boolean }): Promise<unknown>;
}

/** Tolerate common paste mistakes in the env var: whitespace, surrounding quotes, a "Bearer " prefix, "GROQ_API_KEY=". */
export function cleanKey(raw?: string): string {
  let k = (raw ?? "").trim();
  k = k.replace(/^GROQ_API_KEY\s*=\s*/i, "").trim();
  k = k.replace(/^(["'`])(.*)\1$/s, "$2").trim();
  k = k.replace(/^Bearer\s+/i, "").trim();
  return k;
}

export function groqFromEnv(fetchImpl: typeof fetch = fetch): GroqClient | null {
  const key = cleanKey(process.env.GROQ_API_KEY);
  if (!key) return null;
  return createGroq({
    apiKey: key,
    model: process.env.GROQ_MODEL?.trim() || DEFAULT_MODEL,
    fastModel: process.env.GROQ_MODEL_FAST?.trim() || DEFAULT_FAST_MODEL,
    fetchImpl,
  });
}

export function createGroq(opts: { apiKey: string; model: string; fastModel?: string; fetchImpl?: typeof fetch; timeoutMs?: number; retryDelayMs?: number }): GroqClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const retryDelayMs = opts.retryDelayMs ?? 1200;

  async function call(system: string, user: string, maxTokens: number, model: string): Promise<Response> {
    try {
      return await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_completion_tokens: maxTokens,
          response_format: { type: "json_object" },
          // gpt-oss models think before answering; low effort keeps search fast.
          ...(model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (e) {
      throw new GroqError((e as Error).name === "TimeoutError" ? "Groq timed out" : "Couldn't reach Groq");
    }
  }

  return {
    async json(system, user, { maxTokens = 4000, fast = false } = {}) {
      const model = fast ? opts.fastModel ?? opts.model : opts.model;
      let res = await call(system, user, maxTokens, model);
      // Each Groq model has its own rate-limit budget: if the main model is out, use the fast one instead of waiting.
      if (res.status === 429 && !fast && opts.fastModel && opts.fastModel !== opts.model) {
        res = await call(system, user, maxTokens, opts.fastModel);
      }
      if (res.status === 429 || res.status >= 500) {
        const wait = Math.min(Number(res.headers.get("retry-after")) * 1000 || retryDelayMs, 5000);
        await new Promise((r) => setTimeout(r, wait));
        res = await call(system, user, maxTokens, model);
      }
      if (res.status === 401) throw new GroqError("Groq rejected the API key", 401);
      if (res.status === 429) throw new GroqError("Groq rate limit reached, try again in a minute", 429);
      if (!res.ok) throw new GroqError(`Groq returned ${res.status}`, res.status);
      const body = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
      const content = body?.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new GroqError("Groq sent an empty reply");
      try {
        return JSON.parse(content);
      } catch {
        throw new GroqError("Groq reply wasn't valid JSON");
      }
    },
  };
}
