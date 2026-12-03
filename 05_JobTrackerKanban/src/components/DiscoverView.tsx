"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ATS_LABEL, detectBoard, parseSalaryRange, type CompanyRef, type SearchResponse, type SearchResult } from "@/lib/discover";
import { readLocal, writeLocal } from "@/lib/store";
import type { Job } from "@/lib/types";
import { Icon } from "./Icon";
import { avatarColor } from "./JobCard";
import { initials } from "@/lib/logic";

const K_QUERY = "job-tracker-kanban:discover-query";
const K_PROFILE = "job-tracker-kanban:discover-profile";
const K_SELECTED = "job-tracker-kanban:discover-selected";
const K_CUSTOM = "job-tracker-kanban:discover-custom";

const keyOf = (c: { ats: string; slug: string }) => `${c.ats}:${c.slug}`;

const EXAMPLES = [
  "Remote senior frontend engineer, React + TypeScript",
  "Product designer in New York or San Francisco",
  "Machine learning engineer working on LLMs",
  "Entry-level data analyst, not management",
];

interface Props {
  savedUrls: Set<string>;
  onSave: (prefill: Partial<Job>) => void;
}

export function DiscoverView({ savedUrls, onSave }: Props) {
  const [defaults, setDefaults] = useState<(CompanyRef & { on: boolean })[]>([]);
  const [aiEnabled, setAiEnabled] = useState<boolean | null>(null);
  const [custom, setCustom] = useState<CompanyRef[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [profile, setProfile] = useState("");
  const [showCompanies, setShowCompanies] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [boardUrl, setBoardUrl] = useState("");
  const [boardName, setBoardName] = useState("");
  const [boardError, setBoardError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SearchResponse | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setQuery(readLocal(K_QUERY, ""));
    const p = readLocal(K_PROFILE, "");
    setProfile(p);
    setCustom(readLocal<CompanyRef[]>(K_CUSTOM, []).filter((c) => c && typeof c.slug === "string"));
    inputRef.current?.focus();
    fetch("/api/companies")
      .then((r) => r.json())
      .then((d: { companies: (CompanyRef & { on: boolean })[]; aiEnabled: boolean }) => {
        setDefaults(d.companies);
        setAiEnabled(d.aiEnabled);
        const saved = readLocal<string[] | null>(K_SELECTED, null);
        setSelected(new Set(saved ?? d.companies.filter((c) => c.on).map(keyOf)));
      })
      .catch(() => setError("Couldn't load the company list."));
  }, []);

  const all = useMemo(() => {
    const seen = new Set(defaults.map(keyOf));
    return [...defaults, ...custom.filter((c) => !seen.has(keyOf(c)))];
  }, [defaults, custom]);
  const chosen = all.filter((c) => selected.has(keyOf(c)));

  function updateSelected(next: Set<string>) {
    setSelected(next);
    writeLocal(K_SELECTED, [...next]);
  }
  function toggle(c: CompanyRef) {
    const next = new Set(selected);
    if (next.has(keyOf(c))) next.delete(keyOf(c));
    else if (next.size < 40) next.add(keyOf(c));
    updateSelected(next);
  }

  function addBoard(e: React.FormEvent) {
    e.preventDefault();
    const ref = detectBoard(boardUrl);
    if (!ref) {
      setBoardError("Paste a Greenhouse, Lever or Ashby careers link, e.g. jobs.lever.co/company");
      return;
    }
    const name = boardName.trim() || ref.slug.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
    const company: CompanyRef = { ...ref, name: name.slice(0, 60) };
    const nextCustom = [...custom.filter((c) => keyOf(c) !== keyOf(company)), company];
    setCustom(nextCustom);
    writeLocal(K_CUSTOM, nextCustom);
    updateSelected(new Set([...selected, keyOf(company)]));
    setBoardUrl("");
    setBoardName("");
    setBoardError(null);
  }

  function removeCustom(c: CompanyRef) {
    const nextCustom = custom.filter((x) => keyOf(x) !== keyOf(c));
    setCustom(nextCustom);
    writeLocal(K_CUSTOM, nextCustom);
    const next = new Set(selected);
    next.delete(keyOf(c));
    updateSelected(next);
  }

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    if (!query.trim() || loading) return;
    if (!chosen.length) { setError("Pick at least one company to search."); setShowCompanies(true); return; }
    writeLocal(K_QUERY, query);
    writeLocal(K_PROFILE, profile);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, profile, companies: chosen }),
      });
      const body = await res.json().catch(() => ({ error: "Search failed." }));
      if (!res.ok) throw new Error(body.error ?? "Search failed.");
      setData(body as SearchResponse);
      setShowErrors(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  function save(r: SearchResult) {
    const { min, max } = parseSalaryRange(r.salary);
    const notes = [
      r.summary,
      r.reason ? `Why it matches: ${r.reason}` : null,
      r.salary ? `Pay (as posted): ${r.salary}` : null,
      `Found via Discover · ${r.posting.company} on ${ATS_LABEL[r.posting.ats]}`,
    ].filter(Boolean).join("\n\n");
    onSave({
      company: r.posting.company,
      role: r.posting.title,
      stage: "wishlist",
      url: r.posting.url,
      location: r.posting.location.slice(0, 200) || undefined,
      remote: r.posting.remote,
      salaryMin: min,
      salaryMax: max,
      priority: r.score !== null && r.score >= 80 ? "high" : "medium",
      tags: r.stack.slice(0, 4),
      notes,
    });
  }

  const filterChips = data
    ? [
        ...data.filters.titles.map((t) => ({ icon: "building" as const, text: t })),
        ...data.filters.keywords.map((t) => ({ icon: "tag" as const, text: t })),
        ...data.filters.locations.map((t) => ({ icon: "pin" as const, text: t })),
        ...(data.filters.remote === true ? [{ icon: "globe" as const, text: "remote only" }] : []),
        ...(data.filters.seniority ? [{ icon: "trending" as const, text: data.filters.seniority }] : []),
        ...data.filters.exclude.map((t) => ({ icon: "ban" as const, text: `not ${t}` })),
      ]
    : [];

  return (
    <div className="discover">
      <form className="panel discover-search" onSubmit={search}>
        <div className="discover-head">
          <div>
            <h3><Icon name="sparkle" size={16} /> Find jobs across companies</h3>
            <p className="desc">
              Searches live openings on {chosen.length} compan{chosen.length === 1 ? "y" : "ies"}&apos; official job boards.
              {aiEnabled ? " Groq reads your search, then ranks and summarizes the matches." : aiEnabled === false ? " AI is off (no GROQ_API_KEY), so this is a keyword search." : ""}
            </p>
          </div>
          {aiEnabled !== null && (
            <span className={`ai-pill ${aiEnabled ? "on" : ""}`}>
              <Icon name="sparkle" size={12} /> {aiEnabled ? "Groq AI on" : "AI off"}
            </span>
          )}
        </div>
        <div className="discover-bar">
          <div className="search big">
            <span className="icon"><Icon name="search" size={18} /></span>
            <input
              ref={inputRef}
              className="input"
              value={query}
              maxLength={300}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Remote senior React engineer at a fintech, $150k+"
              aria-label="Describe the job you want"
            />
          </div>
          <button type="submit" className="btn primary" disabled={loading || !query.trim()}>
            {loading ? <span className="spinner" aria-hidden /> : <Icon name="search" size={15} />} {loading ? "Searching…" : "Search"}
          </button>
        </div>
        {!query && (
          <div className="examples">
            {EXAMPLES.map((ex) => <button key={ex} type="button" className="chip" onClick={() => setQuery(ex)}>{ex}</button>)}
          </div>
        )}
        <div className="discover-toggles">
          <button type="button" className="chip" aria-expanded={showCompanies} onClick={() => setShowCompanies((v) => !v)}>
            <Icon name="building" size={13} /> Companies · {chosen.length} selected <Icon name="chevron" size={13} className={showCompanies ? "flip" : ""} />
          </button>
          <button type="button" className="chip" aria-expanded={showProfile} aria-pressed={Boolean(profile.trim())} onClick={() => setShowProfile((v) => !v)}>
            <Icon name="user" size={13} /> About me {profile.trim() ? "· added" : "(optional)"} <Icon name="chevron" size={13} className={showProfile ? "flip" : ""} />
          </button>
        </div>

        {showProfile && (
          <label className="field profile-field">
            <span>Your skills and preferences, used to rank matches (saved in this browser only)</span>
            <textarea
              className="textarea"
              maxLength={2000}
              value={profile}
              onChange={(e) => setProfile(e.target.value)}
              onBlur={() => writeLocal(K_PROFILE, profile)}
              placeholder="6 years frontend, React/TypeScript/Next.js, some Node. Want product-focused teams, remote in US time zones, $160k+."
            />
          </label>
        )}

        {showCompanies && (
          <div className="company-picker">
            <div className="row-between">
              <span className="muted small-text">Up to 40 at once. More companies make searches slower.</span>
              <span className="picker-actions">
                <button type="button" className="btn ghost small-btn" onClick={() => updateSelected(new Set(all.slice(0, 40).map(keyOf)))}>Select all</button>
                <button type="button" className="btn ghost small-btn" onClick={() => updateSelected(new Set(defaults.filter((c) => c.on).map(keyOf)))}>Defaults</button>
                <button type="button" className="btn ghost small-btn" onClick={() => updateSelected(new Set())}>Clear</button>
              </span>
            </div>
            <div className="company-chips">
              {all.map((c) => {
                const isCustom = custom.some((x) => keyOf(x) === keyOf(c)) && !defaults.some((d) => keyOf(d) === keyOf(c));
                return (
                  <span key={keyOf(c)} className="company-chip-wrap">
                    <button type="button" className="chip" aria-pressed={selected.has(keyOf(c))} onClick={() => toggle(c)} title={`${ATS_LABEL[c.ats]} · ${c.slug}`}>
                      {selected.has(keyOf(c)) && <Icon name="check" size={12} />} {c.name}
                    </button>
                    {isCustom && (
                      <button type="button" className="chip-x" aria-label={`Remove ${c.name}`} onClick={() => removeCustom(c)}><Icon name="x" size={11} /></button>
                    )}
                  </span>
                );
              })}
            </div>
            <div className="add-board">
              <input className="input" value={boardUrl} onChange={(e) => { setBoardUrl(e.target.value); setBoardError(null); }}
                placeholder="Add a company: paste its Greenhouse, Lever or Ashby careers link" aria-label="Careers page link"
                onKeyDown={(e) => { if (e.key === "Enter") addBoard(e); }} />
              <input className="input name" value={boardName} onChange={(e) => setBoardName(e.target.value)} placeholder="Name (optional)" aria-label="Company name"
                onKeyDown={(e) => { if (e.key === "Enter") addBoard(e); }} />
              <button type="button" className="btn" onClick={addBoard}><Icon name="plus" size={14} /> Add</button>
            </div>
            {boardError && <span className="error-text">{boardError}</span>}
          </div>
        )}
      </form>

      {error && <div className="banner"><Icon name="alert" size={15} /> {error}</div>}

      {loading && (
        <div className="results-grid" aria-busy="true" aria-label="Loading results">
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="result skeleton" />)}
        </div>
      )}

      {!loading && data && (
        <>
          <div className="results-meta">
            <span>
              <strong>{data.results.length}</strong> {data.results.length === 1 ? "match" : "matches"}
              {data.matched > data.results.length && <> (top {data.results.length} of {data.matched})</>}
              {" · "}scanned {data.scanned.toLocaleString()} openings
              {data.aiUsed && !data.aiError && <> · ranked by Groq</>}
            </span>
            {filterChips.length > 0 && (
              <span className="parsed">
                {filterChips.map((c, i) => <span key={i} className="tag"><Icon name={c.icon} size={11} /> {c.text}</span>)}
              </span>
            )}
          </div>
          {data.aiError && (
            <div className="banner">
              <Icon name="alert" size={15} />
              {data.aiError}. {data.results.some((r) => r.score !== null) ? "Some AI steps were skipped, so results may be broader than usual." : "Showing keyword matches instead."}
            </div>
          )}
          {data.errors.length > 0 && (
            <div className="board-errors">
              <button type="button" className="btn ghost small-btn" onClick={() => setShowErrors((v) => !v)}>
                <Icon name="alert" size={13} /> {data.errors.length} compan{data.errors.length === 1 ? "y" : "ies"} couldn&apos;t be searched
              </button>
              {showErrors && <ul>{data.errors.map((e) => <li key={e.company}><strong>{e.company}</strong>: {e.error}</li>)}</ul>}
            </div>
          )}
          {data.results.length === 0 ? (
            <div className="panel empty-results">
              <Icon name="compass" size={26} />
              <p>No openings matched. Try fewer words, a broader title, or more companies.</p>
            </div>
          ) : (
            <div className="results-grid">
              {data.results.map((r) => <ResultCard key={r.posting.id} r={r} saved={savedUrls.has(r.posting.url)} onSave={() => save(r)} />)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ResultCard({ r, saved, onSave }: { r: SearchResult; saved: boolean; onSave: () => void }) {
  const p = r.posting;
  const tone = r.score === null ? "" : r.score >= 75 ? "high" : r.score >= 50 ? "mid" : "low";
  const posted = p.postedAt ? relativeDays(p.postedAt) : null;
  return (
    <article className="result">
      <div className="result-top">
        <div className="avatar" style={{ background: avatarColor(p.company) }} aria-hidden>{initials(p.company)}</div>
        <div className="result-title">
          <a href={p.url} target="_blank" rel="noopener noreferrer" className="role">{p.title}</a>
          <div className="company">{p.company}{p.department ? ` · ${p.department}` : ""}</div>
        </div>
        {r.score !== null && <span className={`score ${tone}`} title="Match score from Groq">{r.score}<small>%</small></span>}
      </div>
      <div className="card-meta">
        {p.location && <span><Icon name="pin" size={13} /> {p.location.length > 60 ? `${p.location.slice(0, 60)}…` : p.location}</span>}
        {p.remote && <span><Icon name="globe" size={13} /> Remote</span>}
        {posted && <span><Icon name="calendar" size={13} /> {posted}</span>}
        {r.salary && <span><Icon name="money" size={13} /> {r.salary}</span>}
      </div>
      {r.reason && <p className="reason"><Icon name="sparkle" size={13} /> {r.reason}</p>}
      {r.summary && <p className="summary">{r.summary}</p>}
      {(r.seniority || r.stack.length > 0) && (
        <div className="tags">
          {r.seniority && <span className="tag strong">{r.seniority}</span>}
          {r.stack.map((s) => <span key={s} className="tag">{s}</span>)}
        </div>
      )}
      <div className="result-actions">
        {saved ? (
          <span className="saved"><Icon name="check" size={14} /> Saved</span>
        ) : (
          <button type="button" className="btn primary small" onClick={onSave}><Icon name="bookmark" size={14} /> Save to Wishlist</button>
        )}
        <a className="btn small" href={p.url} target="_blank" rel="noopener noreferrer"><Icon name="external" size={14} /> Open posting</a>
      </div>
    </article>
  );
}

function relativeDays(isoDate: string): string {
  const days = Math.floor((Date.now() - new Date(isoDate).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}
