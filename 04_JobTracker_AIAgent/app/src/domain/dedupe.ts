import { normalizeCompany, normalizeTitle, urlHash } from "./normalize";

/**
 * Deterministic duplicate detection. No LLM: exact URL match is certain, and same-company +
 * similar-title is a cheap, explainable heuristic. (The blueprint reserves an LLM judgement only
 * for borderline pairs; that is not needed for the MVP.)
 */

export interface DedupeCandidate {
  id: string;
  company: string;
  title: string;
  status: string;
  source_url_hash: string | null;
  created_at: string | Date;
}

export interface DuplicateMatch {
  id: string;
  company: string;
  title: string;
  status: string;
  created_at: string;
  reason: "same_url" | "similar_title";
  score: number;
}

/** Trigram (Dice-style Jaccard) similarity in [0,1], same idea as Postgres pg_trgm. */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const set = new Set<string>();
    for (const word of s.split(" ").filter(Boolean)) {
      const padded = `  ${word} `;
      for (let i = 0; i < padded.length - 2; i++) set.add(padded.slice(i, i + 3));
    }
    return set;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 && gb.size === 0) return 1;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return inter / (ga.size + gb.size - inter);
}

export const TITLE_SIMILARITY_THRESHOLD = 0.5;

export function findDuplicates(
  input: { company: string; title: string; source_url?: string | null },
  candidates: DedupeCandidate[],
  excludeId?: string,
): DuplicateMatch[] {
  const hash = urlHash(input.source_url);
  const company = normalizeCompany(input.company);
  const title = normalizeTitle(input.title);
  const out: DuplicateMatch[] = [];
  for (const c of candidates) {
    if (c.id === excludeId) continue;
    const base = {
      id: c.id, company: c.company, title: c.title, status: c.status,
      created_at: new Date(c.created_at).toISOString(),
    };
    if (hash && c.source_url_hash === hash) {
      out.push({ ...base, reason: "same_url", score: 1 });
      continue;
    }
    if (normalizeCompany(c.company) !== company) continue;
    const score = trigramSimilarity(title, normalizeTitle(c.title));
    if (score >= TITLE_SIMILARITY_THRESHOLD) out.push({ ...base, reason: "similar_title", score });
  }
  return out.sort((a, b) => b.score - a.score);
}
