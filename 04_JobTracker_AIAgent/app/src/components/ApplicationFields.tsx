"use client";

import { fromLocalInput, toLocalInput } from "@/lib/client";

export interface FormValues {
  company: string;
  title: string;
  location: string;
  remote_type: string;
  salary_min: string;
  salary_max: string;
  salary_currency: string;
  salary_period: string;
  source: string;
  source_url: string;
  application_url: string;
  deadline_at: string; // yyyy-mm-dd
  applied_at: string; // yyyy-mm-dd
  jd_summary: string;
  skills_required: string; // comma separated
  skills_nice: string;
  job_description: string;
}

export const emptyForm: FormValues = {
  company: "", title: "", location: "", remote_type: "", salary_min: "", salary_max: "", salary_currency: "",
  salary_period: "", source: "", source_url: "", application_url: "", deadline_at: "", applied_at: "",
  jd_summary: "", skills_required: "", skills_nice: "", job_description: "",
};

type Source = Partial<Record<keyof FormValues, unknown>>;

export function toForm(src: Source): FormValues {
  const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  return {
    ...emptyForm,
    ...Object.fromEntries(Object.entries(src).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : s(v)])),
    deadline_at: toLocalInput(src.deadline_at as string | null),
    applied_at: toLocalInput(src.applied_at as string | null),
  } as FormValues;
}

/** Form values → API payload (types the server validates). */
export function toPayload(v: FormValues) {
  const text = (x: string) => (x.trim() === "" ? null : x.trim());
  const num = (x: string) => (x.trim() === "" ? null : Number(x.replace(/[, ]/g, "")));
  const list = (x: string) => x.split(",").map((t) => t.trim()).filter(Boolean);
  return {
    company: v.company.trim(),
    title: v.title.trim(),
    location: text(v.location),
    remote_type: text(v.remote_type),
    salary_min: num(v.salary_min),
    salary_max: num(v.salary_max),
    salary_currency: text(v.salary_currency)?.toUpperCase() ?? null,
    salary_period: text(v.salary_period),
    source: text(v.source),
    source_url: text(v.source_url),
    application_url: text(v.application_url),
    deadline_at: v.deadline_at ? fromLocalInput(`${v.deadline_at}T23:59`) : null,
    applied_at: fromLocalInput(v.applied_at),
    jd_summary: text(v.jd_summary),
    skills_required: list(v.skills_required),
    skills_nice: list(v.skills_nice),
    job_description: text(v.job_description),
  };
}

export const SOURCES = ["linkedin", "company_site", "referral", "recruiter", "job_board", "indeed", "glassdoor", "other"];

export function ApplicationFields({
  value,
  onChange,
  lowConfidence = [],
  showApplied = true,
}: {
  value: FormValues;
  onChange: (v: FormValues) => void;
  lowConfidence?: string[];
  showApplied?: boolean;
}) {
  const set = (k: keyof FormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    onChange({ ...value, [k]: e.target.value });
  const low = (k: string) => (lowConfidence.includes(k) ? "field-low" : "");
  const hint = (k: string) => lowConfidence.includes(k) && <em style={{ color: "var(--warn)" }}>check this — low confidence</em>;

  return (
    <div className="form-grid">
      <label className={low("company")}><span className="req">Company</span>
        <input required value={value.company} onChange={set("company")} maxLength={200} />{hint("company")}
      </label>
      <label className={low("title")}><span className="req">Job title</span>
        <input required value={value.title} onChange={set("title")} maxLength={200} />{hint("title")}
      </label>
      <label className={low("location")}>Location
        <input value={value.location} onChange={set("location")} />{hint("location")}
      </label>
      <label className={low("remote_type")}>Work arrangement
        <select value={value.remote_type} onChange={set("remote_type")}>
          <option value="">—</option><option value="onsite">On-site</option>
          <option value="hybrid">Hybrid</option><option value="remote">Remote</option>
        </select>
      </label>
      <label>Salary min<input inputMode="numeric" value={value.salary_min} onChange={set("salary_min")} /></label>
      <label>Salary max<input inputMode="numeric" value={value.salary_max} onChange={set("salary_max")} /></label>
      <label>Currency<input value={value.salary_currency} onChange={set("salary_currency")} maxLength={3} placeholder="USD" /></label>
      <label>Per
        <select value={value.salary_period} onChange={set("salary_period")}>
          <option value="">—</option><option value="year">year</option><option value="month">month</option>
          <option value="day">day</option><option value="hour">hour</option>
        </select>
      </label>
      <label>Source
        <select value={value.source} onChange={set("source")}>
          <option value="">—</option>
          {SOURCES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
        </select>
      </label>
      <label>Application deadline<input type="date" value={value.deadline_at} onChange={set("deadline_at")} /></label>
      {showApplied && (
        <label>Applied on<input type="date" value={value.applied_at} onChange={set("applied_at")} /></label>
      )}
      <label className="wide">Job posting link<input type="url" value={value.source_url} onChange={set("source_url")} /></label>
      <label className="wide">Application link (if different)<input type="url" value={value.application_url} onChange={set("application_url")} /></label>
      <label className="wide">Required skills (comma separated)<input value={value.skills_required} onChange={set("skills_required")} /></label>
      <label className="wide">Nice-to-have skills<input value={value.skills_nice} onChange={set("skills_nice")} /></label>
      <label className="wide">Summary<textarea rows={3} value={value.jd_summary} onChange={set("jd_summary")} /></label>
      <details className="wide">
        <summary className="small muted">Full job description</summary>
        <textarea rows={10} value={value.job_description} onChange={set("job_description")} />
      </details>
    </div>
  );
}
