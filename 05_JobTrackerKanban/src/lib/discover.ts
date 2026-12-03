/** Types shared by the Discover UI and the /api/search route. */

export type Ats = "greenhouse" | "lever" | "ashby";
export const ATS_LIST: Ats[] = ["greenhouse", "lever", "ashby"];
export const ATS_LABEL: Record<Ats, string> = { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby" };

export interface CompanyRef {
  ats: Ats;
  slug: string;
  name: string;
}

export interface Posting {
  id: string; // `${ats}:${slug}:${jobId}`
  ats: Ats;
  company: string;
  title: string;
  location: string;
  remote: boolean;
  department?: string;
  url: string;
  postedAt?: string; // ISO
  text: string; // plain-text description, truncated
  salaryText?: string; // as published by the company, never inferred
}

export interface SearchFilters {
  keywords: string[];
  titles: string[];
  locations: string[];
  remote: boolean | null;
  seniority?: string;
  exclude: string[];
}

export interface SearchResult {
  posting: Omit<Posting, "text">;
  score: number | null; // 0..100 from AI ranking; null when AI is off
  reason?: string;
  summary?: string;
  seniority?: string;
  stack: string[];
  salary?: string; // only when grounded in the posting
}

export interface SearchResponse {
  filters: SearchFilters;
  results: SearchResult[];
  scanned: number; // postings fetched across companies
  matched: number; // postings that passed the keyword filter
  errors: { company: string; error: string }[];
  aiUsed: boolean;
  aiError?: string;
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** Turn a pasted careers-page URL into a board reference. Returns null for anything we can't map safely. */
export function detectBoard(input: string): { ats: Ats; slug: string } | null {
  let url: URL;
  try {
    url = new URL(input.trim().startsWith("http") ? input.trim() : `https://${input.trim()}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);
  let ats: Ats | null = null;
  let slug: string | undefined;
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io" || host === "job-boards.eu.greenhouse.io") {
    ats = "greenhouse";
    slug = parts[0] === "embed" ? url.searchParams.get("for") ?? undefined : parts[0];
  } else if (host === "boards-api.greenhouse.io") {
    ats = "greenhouse";
    slug = parts[0] === "v1" && parts[1] === "boards" ? parts[2] : undefined;
  } else if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    ats = "lever";
    slug = parts[0];
  } else if (host === "jobs.ashbyhq.com") {
    ats = "ashby";
    slug = parts[0];
  }
  slug = slug?.toLowerCase();
  return ats && slug && SLUG_RE.test(slug) ? { ats, slug } : null;
}

/** Read a published pay range like "$150K – $210K" or "USD 120,000 – 160,000" into numbers. */
export function parseSalaryRange(text?: string): { min?: number; max?: number } {
  if (!text) return {};
  const nums = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*([kK])?/g)]
    .map((m) => Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1))
    .filter((n) => n >= 1000 && n < 10_000_000);
  if (!nums.length) return {};
  return nums.length === 1 ? { min: Math.round(nums[0]) } : { min: Math.round(Math.min(nums[0], nums[1])), max: Math.round(Math.max(nums[0], nums[1])) };
}
