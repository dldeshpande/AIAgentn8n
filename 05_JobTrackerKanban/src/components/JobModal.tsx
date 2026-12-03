"use client";

import { useEffect, useRef, useState } from "react";
import { STAGES, PRIORITIES, stageInfo } from "@/lib/stages";
import type { JobDraft } from "@/lib/store";
import type { Job, Priority, Stage } from "@/lib/types";
import { Icon } from "./Icon";

interface Props {
  job?: Job;
  /** Values for a new job, e.g. from a Discover search result. */
  prefill?: Partial<Job>;
  initialStage: Stage;
  knownTags: string[];
  onSave: (draft: JobDraft) => void;
  onDelete?: () => void;
  onClose: () => void;
}

interface FormState {
  company: string; role: string; stage: Stage; url: string; location: string; remote: boolean;
  salaryMin: string; salaryMax: string; contactName: string; contactEmail: string;
  priority: Priority; tags: string[]; appliedAt: string; followUpAt: string; notes: string;
}

function toForm(job: Partial<Job> | undefined, stage: Stage): FormState {
  return {
    company: job?.company ?? "", role: job?.role ?? "", stage: job?.stage ?? stage,
    url: job?.url ?? "", location: job?.location ?? "", remote: job?.remote ?? false,
    salaryMin: job?.salaryMin?.toString() ?? "", salaryMax: job?.salaryMax?.toString() ?? "",
    contactName: job?.contactName ?? "", contactEmail: job?.contactEmail ?? "",
    priority: job?.priority ?? "medium", tags: job?.tags ?? [],
    appliedAt: job?.appliedAt ?? "", followUpAt: job?.followUpAt ?? "", notes: job?.notes ?? "",
  };
}

const opt = (s: string) => (s.trim() ? s.trim() : undefined);
const optNum = (s: string) => {
  const n = Number(s.replace(/[,\s]/g, ""));
  return s.trim() && Number.isFinite(n) && n >= 0 ? n : undefined;
};

export function JobModal({ job, prefill, initialStage, knownTags, onSave, onDelete, onClose }: Props) {
  const [f, setF] = useState<FormState>(() => toForm(job ?? prefill, initialStage));
  const [tagText, setTagText] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => { first.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));

  function addTag(raw: string) {
    const t = raw.trim().replace(/^#/, "").toLowerCase().slice(0, 40);
    if (t && !f.tags.includes(t)) set("tags", [...f.tags, t]);
    setTagText("");
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!f.company.trim()) errs.company = "Company is required";
    if (!f.role.trim()) errs.role = "Role is required";
    if (f.url.trim() && !/^https?:\/\//i.test(f.url.trim())) errs.url = "Link must start with http:// or https://";
    const min = optNum(f.salaryMin), max = optNum(f.salaryMax);
    if (f.salaryMin.trim() && min === undefined) errs.salary = "Salary must be a number";
    if (f.salaryMax.trim() && max === undefined) errs.salary = "Salary must be a number";
    if (min !== undefined && max !== undefined && min > max) errs.salary = "Min is above max";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const pending = tagText.trim() ? [...new Set([...f.tags, tagText.trim().replace(/^#/, "").toLowerCase()])] : f.tags;
    onSave({
      company: f.company.trim(), role: f.role.trim(), stage: f.stage, url: opt(f.url), location: opt(f.location),
      remote: f.remote, salaryMin: min, salaryMax: max, contactName: opt(f.contactName), contactEmail: opt(f.contactEmail),
      priority: f.priority, tags: pending, appliedAt: opt(f.appliedAt), followUpAt: opt(f.followUpAt), notes: opt(f.notes),
    });
  }

  const suggestions = knownTags.filter((t) => !f.tags.includes(t) && t.includes(tagText.toLowerCase())).slice(0, 6);

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="job-modal-title" onSubmit={submit} noValidate>
        <div className="modal-head">
          <h2 id="job-modal-title">{job ? "Edit job" : "Add job"}</h2>
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>

        <div className="modal-body">
          <div className="form-grid">
            <label className="field">
              <span className="req">Company</span>
              <input ref={first} className="input" value={f.company} onChange={(e) => set("company", e.target.value)} placeholder="Acme Inc." maxLength={200} />
              {errors.company && <span className="error-text">{errors.company}</span>}
            </label>
            <label className="field">
              <span className="req">Role</span>
              <input className="input" value={f.role} onChange={(e) => set("role", e.target.value)} placeholder="Senior Frontend Engineer" maxLength={200} />
              {errors.role && <span className="error-text">{errors.role}</span>}
            </label>

            <div className="field wide">
              <span>Stage</span>
              <div className="stage-pick" role="group" aria-label="Stage">
                {STAGES.map((s) => (
                  <button key={s.id} type="button" className="chip" style={{ ["--c" as string]: s.color }} aria-pressed={f.stage === s.id} onClick={() => set("stage", s.id)}>
                    <span style={{ color: s.color, display: "inline-flex" }}><Icon name={s.icon} size={13} /></span> {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <span>Priority</span>
              <div className="stage-pick" role="group" aria-label="Priority">
                {PRIORITIES.map((p) => (
                  <button key={p.id} type="button" className="chip" aria-pressed={f.priority === p.id} onClick={() => set("priority", p.id)}>
                    <span className="pdot" style={{ background: p.id === "high" ? "var(--danger)" : p.id === "medium" ? "var(--warn)" : "var(--faint)" }} /> {p.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="field">
              <span>Job link</span>
              <input className="input" type="url" value={f.url} onChange={(e) => set("url", e.target.value)} placeholder="https://…" />
              {errors.url && <span className="error-text">{errors.url}</span>}
            </label>

            <label className="field">
              <span>Location</span>
              <input className="input" value={f.location} onChange={(e) => set("location", e.target.value)} placeholder="Berlin, Germany" />
            </label>
            <div className="field">
              <span>Work style</span>
              <label className="check"><input type="checkbox" checked={f.remote} onChange={(e) => set("remote", e.target.checked)} /> Remote friendly</label>
            </div>

            <div className="field wide">
              <span>Salary range (yearly)</span>
              <div className="field-row">
                <input className="input" inputMode="numeric" value={f.salaryMin} onChange={(e) => set("salaryMin", e.target.value)} placeholder="Min, e.g. 90000" aria-label="Minimum salary" />
                <input className="input" inputMode="numeric" value={f.salaryMax} onChange={(e) => set("salaryMax", e.target.value)} placeholder="Max, e.g. 120000" aria-label="Maximum salary" />
              </div>
              {errors.salary && <span className="error-text">{errors.salary}</span>}
            </div>

            <label className="field">
              <span>Date applied</span>
              <input className="input" type="date" value={f.appliedAt} onChange={(e) => set("appliedAt", e.target.value)} />
            </label>
            <label className="field">
              <span>Follow up on</span>
              <input className="input" type="date" value={f.followUpAt} onChange={(e) => set("followUpAt", e.target.value)} />
            </label>

            <label className="field">
              <span>Contact name</span>
              <input className="input" value={f.contactName} onChange={(e) => set("contactName", e.target.value)} placeholder="Recruiter or referral" />
            </label>
            <label className="field">
              <span>Contact email</span>
              <input className="input" type="email" value={f.contactEmail} onChange={(e) => set("contactEmail", e.target.value)} placeholder="name@company.com" />
            </label>

            <div className="field wide">
              <span>Tags</span>
              <div className="tag-input">
                {f.tags.map((t) => (
                  <span key={t} className="tag">{t}<button type="button" aria-label={`Remove tag ${t}`} onClick={() => set("tags", f.tags.filter((x) => x !== t))}><Icon name="x" size={11} /></button></span>
                ))}
                <input
                  value={tagText}
                  onChange={(e) => setTagText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addTag(tagText); }
                    if (e.key === "Backspace" && !tagText && f.tags.length) set("tags", f.tags.slice(0, -1));
                  }}
                  placeholder={f.tags.length ? "" : "frontend, referral, dream-job… (Enter to add)"}
                  aria-label="Add tag"
                />
              </div>
              {suggestions.length > 0 && (
                <div className="tags">
                  {suggestions.map((t) => <button key={t} type="button" className="chip" onClick={() => addTag(t)}><Icon name="plus" size={12} /> {t}</button>)}
                </div>
              )}
            </div>

            <label className="field wide">
              <span>Notes</span>
              <textarea className="textarea" value={f.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Interview prep, questions to ask, how you found it…" />
            </label>
          </div>

          {job && job.history.length > 0 && (
            <>
              <div className="section-title">Timeline</div>
              <ol className="history">
                {[...job.history].reverse().map((h, i) => (
                  <li key={i} style={{ ["--c" as string]: stageInfo(h.stage).color }}>
                    {i === job.history.length - 1 ? "Added to" : "Moved to"} <strong>{stageInfo(h.stage).label}</strong>
                    <time dateTime={h.at}>{new Date(h.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>

        <div className="modal-foot">
          {job && onDelete && <button type="button" className="btn danger" onClick={onDelete}><Icon name="trash" size={15} /> Delete</button>}
          {job?.url && <a className="btn" href={job.url} target="_blank" rel="noopener noreferrer"><Icon name="external" size={15} /> Open posting</a>}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary">{job ? "Save changes" : "Add job"}</button>
        </div>
      </form>
    </div>
  );
}
