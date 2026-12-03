import { SLUG_RE, type Ats, type CompanyRef, type Posting } from "@/lib/discover";

const TEXT_LIMIT = 6000;
const TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 15 * 60_000;
const UA = "JobTrackerKanban/1.0 (+https://github.com/dldeshpande/AIAgentn8n)";

/* ---------------- text helpers ---------------- */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k in ENTITIES) return ENTITIES[k];
    if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16) || 32);
    if (k.startsWith("#")) return String.fromCodePoint(parseInt(k.slice(1), 10) || 32);
    return m;
  });
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|li|h[1-6]|br|tr)>|<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

const clip = (s: string, n = TEXT_LIMIT) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

const REMOTE_RE = /\bremote\b|\banywhere\b|work from home/i;

/** Find a published pay range in posting text, e.g. "$150,000 - $210,000" or "£80K–£95K". */
export function findSalary(text: string): string | undefined {
  const m = text.match(/(?:[$£€]|USD|EUR|GBP|CAD)\s?\d[\d,.]*\s?[kK]?\s?(?:[-–—]|to)\s?(?:[$£€]|USD|EUR|GBP|CAD)?\s?\d[\d,.]*\s?[kK]?/);
  return m?.[0].replace(/\s+/g, " ").trim();
}

/* ---------------- normalizers ---------------- */

type Json = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const iso = (v: unknown) => {
  const d = typeof v === "number" ? new Date(v) : typeof v === "string" ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : undefined;
};
const safeUrl = (v: unknown) => (/^https:\/\//i.test(s(v)) ? s(v) : "");

export function normalizeGreenhouse(data: unknown, ref: CompanyRef): Posting[] {
  const jobs = (data as { jobs?: Json[] })?.jobs;
  if (!Array.isArray(jobs)) return [];
  return jobs.flatMap((j) => {
    const url = safeUrl(j.absolute_url);
    const title = s(j.title);
    if (!url || !title) return [];
    const text = htmlToText(decodeEntities(s(j.content)));
    const location = s((j.location as Json)?.name);
    const department = s((j.departments as Json[] | undefined)?.[0]?.name).replace(/^\d+\s+/, "");
    return [{
      id: `greenhouse:${ref.slug}:${s(String(j.id ?? ""))}`,
      ats: "greenhouse" as const,
      company: s(j.company_name) || ref.name,
      title,
      location,
      remote: REMOTE_RE.test(location),
      department: department || undefined,
      url,
      postedAt: iso(j.first_published) ?? iso(j.updated_at),
      text: clip(text),
      salaryText: findSalary(text),
    }];
  });
}

export function normalizeLever(data: unknown, ref: CompanyRef): Posting[] {
  if (!Array.isArray(data)) return [];
  return (data as Json[]).flatMap((j) => {
    const url = safeUrl(j.hostedUrl);
    const title = s(j.text);
    if (!url || !title) return [];
    const cat = (j.categories ?? {}) as Json;
    const location = s(cat.location) || (Array.isArray(cat.allLocations) ? (cat.allLocations as string[]).join(", ") : "");
    const text = [s(j.openingPlain), s(j.descriptionBodyPlain) || s(j.descriptionPlain), s(j.additionalPlain)].filter(Boolean).join("\n");
    const range = j.salaryRange as Json | undefined;
    const salary = range && typeof range.min === "number" && typeof range.max === "number"
      ? `${s(range.currency) || "$"} ${range.min.toLocaleString("en-US")} – ${range.max.toLocaleString("en-US")}`
      : findSalary(text);
    return [{
      id: `lever:${ref.slug}:${s(j.id)}`,
      ats: "lever" as const,
      company: ref.name,
      title,
      location,
      remote: s(j.workplaceType).toLowerCase() === "remote" || REMOTE_RE.test(location),
      department: s(cat.team) || s(cat.department) || undefined,
      url,
      postedAt: iso(j.createdAt),
      text: clip(text),
      salaryText: salary,
    }];
  });
}

export function normalizeAshby(data: unknown, ref: CompanyRef): Posting[] {
  const jobs = (data as { jobs?: Json[] })?.jobs;
  if (!Array.isArray(jobs)) return [];
  return jobs.flatMap((j) => {
    if (j.isListed === false) return [];
    const url = safeUrl(j.jobUrl);
    const title = s(j.title);
    if (!url || !title) return [];
    const secondary = Array.isArray(j.secondaryLocations) ? (j.secondaryLocations as Json[]).map((l) => s(l.location)).filter(Boolean) : [];
    const location = [s(j.location), ...secondary].filter(Boolean).join(" · ");
    const text = s(j.descriptionPlain) || htmlToText(s(j.descriptionHtml));
    const comp = j.compensation as Json | undefined;
    return [{
      id: `ashby:${ref.slug}:${s(j.id)}`,
      ats: "ashby" as const,
      company: ref.name,
      title,
      location,
      remote: j.isRemote === true || s(j.workplaceType).toLowerCase() === "remote" || REMOTE_RE.test(location),
      department: s(j.department) || undefined,
      url,
      postedAt: iso(j.publishedAt),
      text: clip(text),
      salaryText: s(comp?.scrapeableCompensationSalarySummary) || s(comp?.compensationTierSummary) || findSalary(text),
    }];
  });
}

/* ---------------- fetching ---------------- */

const ENDPOINT: Record<Ats, (slug: string) => string> = {
  greenhouse: (slug) => `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`,
  lever: (slug) => `https://api.lever.co/v0/postings/${slug}?mode=json`,
  ashby: (slug) => `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`,
};
const NORMALIZE: Record<Ats, (data: unknown, ref: CompanyRef) => Posting[]> = {
  greenhouse: normalizeGreenhouse,
  lever: normalizeLever,
  ashby: normalizeAshby,
};

// Boards can be several MB (over Next's 2 MB fetch-cache limit), so keep normalized postings in memory instead.
const cache = new Map<string, { at: number; postings: Posting[] }>();

export class BoardError extends Error {}

export async function fetchBoard(ref: CompanyRef, fetchImpl: typeof fetch = fetch): Promise<Posting[]> {
  if (!SLUG_RE.test(ref.slug)) throw new BoardError("Invalid company id");
  const key = `${ref.ats}:${ref.slug}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.postings;
  let res: Response;
  try {
    res = await fetchImpl(ENDPOINT[ref.ats](ref.slug), {
      headers: { Accept: "application/json", "User-Agent": UA },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (e) {
    throw new BoardError((e as Error).name === "TimeoutError" ? "Timed out" : "Couldn't reach the job board");
  }
  if (res.status === 404) throw new BoardError("Board not found");
  if (!res.ok) throw new BoardError(`Job board returned ${res.status}`);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new BoardError("Job board sent invalid data");
  }
  const postings = NORMALIZE[ref.ats](data, ref);
  cache.set(key, { at: Date.now(), postings });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return postings;
}

export function clearBoardCache() {
  cache.clear();
}
