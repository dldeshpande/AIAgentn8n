import { ATS_LIST, SLUG_RE, type CompanyRef } from "@/lib/discover";
import { MAX_COMPANIES } from "./search";

/* Best-effort per-IP limit. Each serverless instance keeps its own window. */
const WINDOW_MS = 60_000;
const LIMIT = 10;
const hits = new Map<string, number[]>();

export function rateLimited(ip: string, now = Date.now()): boolean {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= LIMIT) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.delete(hits.keys().next().value!);
  return false;
}

export type ParsedInput = { query: string; profile: string; companies: CompanyRef[] };

export function parseInput(body: unknown): { ok: true; value: ParsedInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Expected a JSON body." };
  const b = body as Record<string, unknown>;
  const query = typeof b.query === "string" ? b.query.trim() : "";
  const profile = typeof b.profile === "string" ? b.profile.trim() : "";
  if (!query) return { ok: false, error: "Type what kind of job you're looking for." };
  if (query.length > 300) return { ok: false, error: "Keep the search under 300 characters." };
  if (profile.length > 2000) return { ok: false, error: "Keep the profile under 2,000 characters." };
  if (!Array.isArray(b.companies) || b.companies.length === 0) return { ok: false, error: "Pick at least one company." };
  if (b.companies.length > MAX_COMPANIES) return { ok: false, error: `Pick at most ${MAX_COMPANIES} companies.` };
  const seen = new Set<string>();
  const companies: CompanyRef[] = [];
  for (const c of b.companies as Record<string, unknown>[]) {
    const ats = c?.ats;
    const slug = typeof c?.slug === "string" ? c.slug.toLowerCase() : "";
    if (typeof ats !== "string" || !(ATS_LIST as string[]).includes(ats) || !SLUG_RE.test(slug)) {
      return { ok: false, error: "One of the companies isn't a valid job board." };
    }
    const key = `${ats}:${slug}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = typeof c.name === "string" && c.name.trim() ? c.name.trim().slice(0, 60) : slug;
    companies.push({ ats: ats as CompanyRef["ats"], slug, name });
  }
  return { ok: true, value: { query, profile, companies } };
}
