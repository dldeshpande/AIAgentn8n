"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Board } from "@/components/Board";
import { JobModal } from "@/components/JobModal";
import { StatsView } from "@/components/StatsView";
import { allTags, computeStats, exportJson, isoDate, matchesFilters, parseImport } from "@/lib/logic";
import { PRIORITIES } from "@/lib/stages";
import { readLocal, useJobs, writeLocal } from "@/lib/store";
import { EMPTY_FILTERS, type Filters, type Job, type SortMode, type Stage } from "@/lib/types";

type Sort = SortMode | "manual";
type ModalState = { mode: "new"; stage: Stage } | { mode: "edit"; id: string } | null;
type Toast = { text: string; undo?: () => void } | null;

const SORT_LABEL: Record<Sort, string> = {
  newest: "↓ Newest first",
  oldest: "↑ Oldest first",
  company: "A–Z Company",
  priority: "🔥 Priority",
  manual: "✋ Custom order",
};
const PREF_SORT = "job-tracker-kanban:sort";
const PREF_THEME = "job-tracker-kanban:theme";

export default function Home() {
  const store = useJobs();
  const { jobs, loaded } = store;
  const [now, setNow] = useState(() => new Date());
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<Sort>("newest");
  const [view, setView] = useState<"board" | "insights">("board");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [modal, setModal] = useState<ModalState>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [pendingImport, setPendingImport] = useState<{ jobs: Job[]; skipped: number } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Preferences
  useEffect(() => {
    const s = readLocal<Sort>(PREF_SORT, "newest");
    if (s in SORT_LABEL) setSort(s);
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const changeSort = (s: Sort) => { setSort(s); writeLocal(PREF_SORT, s); };
  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    writeLocal(PREF_THEME, next);
  };

  const showToast = useCallback((t: Toast) => {
    clearTimeout(toastTimer.current);
    setToast(t);
    if (t) toastTimer.current = setTimeout(() => setToast(null), t.undo ? 6000 : 3500);
  }, []);

  // Keyboard shortcuts: N = new job, / = search, B / I = switch view.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (modal || pendingImport || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el.closest("input, textarea, select, [contenteditable]")) {
        if (e.key === "Escape" && el === searchRef.current) searchRef.current?.blur();
        return;
      }
      if (e.key === "n" || e.key === "N") { e.preventDefault(); setModal({ mode: "new", stage: "wishlist" }); }
      else if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "b") setView("board");
      else if (e.key === "i") setView("insights");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, pendingImport]);

  const stats = useMemo(() => computeStats(jobs, now), [jobs, now]);
  const tags = useMemo(() => allTags(jobs), [jobs]);
  const visible = useMemo(() => jobs.filter((j) => matchesFilters(j, filters, now)), [jobs, filters, now]);
  const filtering = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);
  const editing = modal?.mode === "edit" ? jobs.find((j) => j.id === modal.id) : undefined;

  function doExport() {
    const blob = new Blob([exportJson(jobs)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `job-tracker-${isoDate(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast({ text: `Exported ${jobs.length} job${jobs.length === 1 ? "" : "s"}` });
  }

  async function onImportFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 5_000_000) { showToast({ text: "That file is too large (max 5 MB)." }); return; }
    const result = parseImport(await file.text(), new Date());
    if (!result.ok) { showToast({ text: result.error }); return; }
    if (jobs.length === 0) applyImport("replace", result);
    else setPendingImport(result);
  }

  function applyImport(mode: "merge" | "replace", data: { jobs: Job[]; skipped: number }) {
    if (mode === "replace") store.replaceAll(data.jobs); else store.merge(data.jobs);
    setPendingImport(null);
    showToast({ text: `Imported ${data.jobs.length} job${data.jobs.length === 1 ? "" : "s"}${data.skipped ? ` · skipped ${data.skipped} invalid` : ""}` });
  }

  const setFilter = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <div className="logo" aria-hidden>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m20 20-4.6-4.6" />
              <rect x="7.5" y="9" width="6" height="4.5" rx="1" />
              <path d="M9.3 9V8h2.4v1" />
            </svg>
          </div>
          <div>
            <h1>Job Tracker</h1>
            <p>Your hunt, organised. Stored locally in your browser.</p>
          </div>
        </div>
        <div className="toolbar">
          <div className="search">
            <span className="icon" aria-hidden>🔍</span>
            <input
              ref={searchRef}
              className="input"
              type="search"
              placeholder="Search company, role, tag…"
              aria-label="Search jobs"
              value={filters.query}
              onChange={(e) => setFilter("query", e.target.value)}
            />
            {!filters.query && <kbd aria-hidden>/</kbd>}
          </div>
          <select className="select sort" aria-label="Sort cards" value={sort} onChange={(e) => changeSort(e.target.value as Sort)}>
            {(Object.keys(SORT_LABEL) as Sort[]).map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
          </select>
          <button type="button" className="btn" onClick={doExport} disabled={!jobs.length} title="Download a JSON backup">⭳ <span className="label-text">Export</span></button>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()} title="Restore from a JSON backup">⭱ <span className="label-text">Import</span></button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { onImportFile(e.target.files?.[0]); e.target.value = ""; }} />
          <button
            type="button"
            className="btn icon bell"
            aria-pressed={filters.remindersOnly}
            aria-label={`${stats.reminders} jobs need action. Show only these.`}
            title="Show jobs that need action"
            onClick={() => setFilter("remindersOnly", !filters.remindersOnly)}
          >🔔{stats.reminders > 0 && <span className="count">{stats.reminders}</span>}</button>
          <button type="button" className="btn icon" onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} title="Toggle theme">
            {theme === "dark" ? "🌙" : "☀️"}
          </button>
          <button type="button" className="btn primary" onClick={() => setModal({ mode: "new", stage: "wishlist" })}>+ Add job</button>
        </div>
      </header>

      {store.saveFailed && <div className="banner">⚠️ Your browser is blocking storage, so changes won&apos;t be kept after you close this tab. Use Export to save a backup.</div>}

      <section className="stats" aria-label="Summary">
        <StatTile ico="📋" color="var(--st-wishlist)" value={stats.total} label="Total" />
        <StatTile ico="📨" color="var(--st-applied)" value={stats.applied} label="Applied" />
        <StatTile ico="📈" color="var(--st-interview)" value={stats.interviewRate === null ? "0%" : `${Math.round(stats.interviewRate * 100)}%`} label="Interview rate" sub={`${stats.interviews} interviews`} />
        <StatTile ico="🎉" color="var(--st-offer)" value={stats.offers} label="Offers" />
      </section>

      <div className="subbar">
        <div className="tabs" role="tablist" aria-label="View">
          <button type="button" role="tab" className="tab" aria-selected={view === "board"} onClick={() => setView("board")}>📋 Board</button>
          <button type="button" role="tab" className="tab" aria-selected={view === "insights"} onClick={() => setView("insights")}>📊 Insights</button>
        </div>
        {view === "board" && (
          <div className="filters" role="group" aria-label="Filters">
            {PRIORITIES.map((p) => (
              <button key={p.id} type="button" className="chip" aria-pressed={filters.priority === p.id}
                onClick={() => setFilter("priority", filters.priority === p.id ? "all" : p.id)}>
                <span className="pdot" style={{ background: p.id === "high" ? "var(--danger)" : p.id === "medium" ? "var(--warn)" : "var(--faint)" }} /> {p.label}
              </button>
            ))}
            <span className="sep" />
            <button type="button" className="chip" aria-pressed={filters.remoteOnly} onClick={() => setFilter("remoteOnly", !filters.remoteOnly)}>🌍 Remote</button>
            <button type="button" className="chip" aria-pressed={filters.remindersOnly} onClick={() => setFilter("remindersOnly", !filters.remindersOnly)}>⏰ Needs action</button>
            {tags.length > 0 && (
              <select className="select" aria-label="Filter by tag" value={filters.tag} onChange={(e) => setFilter("tag", e.target.value)}>
                <option value="all"># All tags</option>
                {tags.map((t) => <option key={t} value={t}>#{t}</option>)}
              </select>
            )}
            {filtering && <button type="button" className="chip" onClick={() => setFilters(EMPTY_FILTERS)}>✕ Clear</button>}
          </div>
        )}
        {view === "board" && filtering && <span className="result-note">Showing {visible.length} of {jobs.length}</span>}
        {view === "board" && sort !== "manual" && jobs.length > 1 && !filtering && (
          <span className="result-note hint">Pick “Custom order” to reorder cards by dragging</span>
        )}
      </div>

      {view === "board" ? (
        <Board
          jobs={loaded ? visible : []}
          totalJobs={loaded ? jobs.length : 1}
          sort={sort}
          now={now}
          onOpen={(id) => setModal({ mode: "edit", id })}
          onAdd={(stage) => setModal({ mode: "new", stage })}
          onMove={(id, to, index) => store.move(id, to, index)}
        />
      ) : (
        <StatsView jobs={jobs} now={now} onOpen={(id) => setModal({ mode: "edit", id })} />
      )}

      <div className="shortcuts" aria-hidden>
        <span><kbd>N</kbd> new job</span>
        <span><kbd>/</kbd> search</span>
        <span><kbd>B</kbd>/<kbd>I</kbd> board · insights</span>
        <span><kbd>Shift</kbd>+<kbd>←</kbd><kbd>→</kbd> move focused card</span>
        <span><kbd>Esc</kbd> close</span>
      </div>

      {modal && (
        <JobModal
          key={modal.mode === "edit" ? modal.id : `new-${modal.stage}`}
          job={editing}
          initialStage={modal.mode === "new" ? modal.stage : "wishlist"}
          knownTags={tags}
          onClose={() => setModal(null)}
          onSave={(draft) => {
            if (editing) { store.update(editing.id, draft); showToast({ text: "Changes saved" }); }
            else { store.add(draft); showToast({ text: `Added ${draft.role} at ${draft.company}` }); }
            setModal(null);
          }}
          onDelete={editing ? () => {
            store.remove(editing.id);
            setModal(null);
            showToast({ text: `Deleted ${editing.company}`, undo: () => { store.undoRemove(); showToast(null); } });
          } : undefined}
        />
      )}

      {pendingImport && (
        <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setPendingImport(null); }}>
          <div className="modal small" role="dialog" aria-modal="true" aria-labelledby="import-title">
            <div className="modal-head"><h2 id="import-title">Import {pendingImport.jobs.length} jobs</h2></div>
            <div className="modal-body">
              <p className="muted">You already have {jobs.length} job{jobs.length === 1 ? "" : "s"}. Merge keeps them and updates any with the same ID; Replace swaps everything for the file&apos;s contents.</p>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn" onClick={() => setPendingImport(null)}>Cancel</button>
              <span className="spacer" />
              <button type="button" className="btn danger" onClick={() => applyImport("replace", pendingImport)}>Replace all</button>
              <button type="button" className="btn primary" onClick={() => applyImport("merge", pendingImport)} autoFocus>Merge</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" className="btn" onClick={toast.undo}>↶ Undo</button>}
          <button type="button" className="btn ghost icon" aria-label="Dismiss" onClick={() => setToast(null)}>✕</button>
        </div>
      )}
    </div>
  );
}

function StatTile({ ico, color, value, label, sub }: { ico: string; color: string; value: number | string; label: string; sub?: string }) {
  return (
    <div className="stat" style={{ ["--c" as string]: color }}>
      <div className="ico" aria-hidden>{ico}</div>
      <div>
        <div className="val">{value}</div>
        <div className="lbl">{label}</div>
        {sub && <div className="sub">{sub}</div>}
      </div>
    </div>
  );
}
