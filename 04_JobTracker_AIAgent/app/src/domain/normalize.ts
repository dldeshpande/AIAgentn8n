import { createHash } from "node:crypto";

/** Legal-entity suffixes dropped when comparing company names ("Acme Inc." ≡ "ACME"). */
const COMPANY_SUFFIXES = new Set([
  "inc", "incorporated", "llc", "ltd", "limited", "plc", "gmbh", "ag", "sa", "sas", "bv", "nv",
  "co", "corp", "corporation", "company", "pvt", "private", "pte", "srl", "spa", "oy", "ab", "kg",
]);

const SENIORITY_SYNONYMS: Record<string, string> = {
  sr: "senior", snr: "senior", jr: "junior", jnr: "junior", mgr: "manager", eng: "engineer",
  engr: "engineer", dev: "developer", ii: "2", iii: "3", iv: "4", i: "1",
};

const words = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9+#]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

export function normalizeCompany(name: string): string {
  const w = words(name);
  while (w.length > 1 && COMPANY_SUFFIXES.has(w[w.length - 1])) w.pop();
  return w.join(" ");
}

export function normalizeTitle(title: string): string {
  return words(title.replace(/\(.*?\)/g, " "))
    .map((t) => SENIORITY_SYNONYMS[t] ?? t)
    .join(" ");
}

const TRACKING_PARAMS = /^(utm_.*|gh_src|ref|refid|source|src|trk|trackingid|lipi|fbclid|gclid|mc_.*)$/i;

/**
 * Canonical form of a job URL for exact-duplicate detection: lower-case host without "www.",
 * no fragment, no tracking parameters, sorted query, no trailing slash.
 */
export function canonicalUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !TRACKING_PARAMS.test(k))
    .sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? "?" + new URLSearchParams(params).toString() : "";
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const pathname = u.pathname.replace(/\/+$/, "") || "/";
  return `${host}${pathname}${query}`;
}

export function urlHash(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const c = canonicalUrl(raw);
  return c ? createHash("sha256").update(c).digest("hex") : null;
}
