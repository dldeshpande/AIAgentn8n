"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError, fmtDate } from "@/lib/client";
import { ApplicationFields, emptyForm, toForm, toPayload, type FormValues } from "@/components/ApplicationFields";

interface Duplicate {
  id: string;
  company: string;
  title: string;
  status: string;
  created_at: string;
  reason: "same_url" | "similar_title";
}

interface ExtractResponse {
  extraction: {
    fields: Record<string, unknown>;
    low_confidence: string[];
    warnings: string[];
    meta: Record<string, unknown>;
  };
  duplicates: Duplicate[];
}

export default function AddJobPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"paste" | "link" | "manual">("paste");
  const [input, setInput] = useState("");
  const [form, setForm] = useState<FormValues | null>(null);
  const [low, setLow] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [meta, setMeta] = useState<Record<string, unknown> | null>(null);
  const [duplicates, setDuplicates] = useState<Duplicate[]>([]);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function extract() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<ExtractResponse>("/api/v1/extractions", {
        body: mode === "link" ? { url: input.trim() } : { text: input },
      });
      setForm(toForm(r.extraction.fields));
      setLow(r.extraction.low_confidence);
      setWarnings(r.extraction.warnings);
      setMeta(r.extraction.meta);
      setDuplicates(r.duplicates);
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && (e.code === "ai_unavailable" || e.code.startsWith("page_") || e.code === "fetch_failed")) {
        setError(`${(e as Error).message} You can also enter the details manually.`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function save(allowDuplicate: boolean) {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        ...toPayload(form),
        status: applied ? "applied" : "saved",
        applied_at: applied ? toPayload(form).applied_at : null,
        extraction_meta: meta,
        allow_duplicate: allowDuplicate,
      };
      const r = await api<{ application: { id: string } }>("/api/v1/applications", { body: payload });
      router.push(`/applications/${r.application.id}`);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && (e.code === "possible_duplicate" || e.code === "duplicate_url")) {
        setDuplicates((e.details as { duplicates: Duplicate[] }).duplicates);
      }
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const exactDuplicate = duplicates.some((d) => d.reason === "same_url");

  return (
    <div className="stack" style={{ maxWidth: 960 }}>
      <h1>Add a job</h1>
      {!form && (
        <div className="card stack">
          <div className="row">
            <button className={mode === "paste" ? "primary" : ""} onClick={() => setMode("paste")}>Paste description</button>
            <button className={mode === "link" ? "primary" : ""} onClick={() => setMode("link")}>From a link</button>
            <button className={mode === "manual" ? "primary" : ""} onClick={() => { setMode("manual"); setForm(emptyForm); }}>
              Enter manually
            </button>
          </div>
          {mode === "paste" && (
            <textarea rows={12} placeholder="Paste the full job description here…" value={input} onChange={(e) => setInput(e.target.value)} />
          )}
          {mode === "link" && (
            <input type="url" placeholder="https://company.com/careers/job-123" value={input} onChange={(e) => setInput(e.target.value)} />
          )}
          <div className="row">
            <button className="primary" disabled={busy || input.trim().length < 10} onClick={extract}>
              {busy ? "Reading the posting…" : "✦ Extract details"}
            </button>
            <span className="muted small">You'll review everything before it's saved.</span>
          </div>
          {error && <p className="error">{error} <button className="link" onClick={() => setForm(emptyForm)}>Enter manually</button></p>}
        </div>
      )}

      {form && (
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            save(false);
          }}
        >
          {meta && (
            <div className="notice ai small">
              <span className="ai-tag">✦ Extracted by AI</span> — check the fields below. Fields we couldn't find are left
              empty rather than guessed{low.length > 0 && "; highlighted fields have low confidence"}.
            </div>
          )}
          {warnings.map((w) => <div key={w} className="notice warn small">{w}</div>)}
          {duplicates.length > 0 && (
            <div className="notice warn">
              <strong>{exactDuplicate ? "You already saved this posting:" : "Possible duplicate:"}</strong>
              <ul>
                {duplicates.map((d) => (
                  <li key={d.id}>
                    <Link href={`/applications/${d.id}`} target="_blank">{d.company} — {d.title}</Link>{" "}
                    <span className="muted small">({d.status}, added {fmtDate(d.created_at)})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ApplicationFields value={form} onChange={setForm} lowConfidence={low} showApplied={applied} />
          <label className="row" style={{ flexDirection: "row", color: "var(--text)" }}>
            <input type="checkbox" style={{ width: "auto" }} checked={applied} onChange={(e) => setApplied(e.target.checked)} />
            I've already applied
          </label>
          {error && <p className="error">{error}</p>}
          <div className="row">
            {duplicates.length > 0 && !exactDuplicate ? (
              <button type="button" className="primary" disabled={busy} onClick={() => save(true)}>Save anyway</button>
            ) : (
              <button className="primary" disabled={busy || exactDuplicate}>Save {applied ? "as Applied" : "to Saved"}</button>
            )}
            <button type="button" onClick={() => { setForm(null); setMeta(null); setDuplicates([]); setWarnings([]); setLow([]); setError(null); }}>
              Start over
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
