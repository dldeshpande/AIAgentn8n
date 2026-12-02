"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, fmtDate } from "@/lib/client";

export interface Suggestion {
  id: string;
  type: "status_change" | "follow_up" | "field_update" | "merge_duplicate";
  application_id: string | null;
  payload: Record<string, unknown>;
  payload_hash: string;
  rationale: string;
  evidence: { kind: string; id: string }[];
  source: "rules" | "llm" | "user";
  created_at: string;
  expires_at: string;
  company?: string | null;
  job_title?: string | null;
  current_status?: string | null;
}

const TITLES: Record<Suggestion["type"], string> = {
  status_change: "Status change",
  follow_up: "Follow-up email draft",
  field_update: "Update details",
  merge_duplicate: "Merge duplicate",
};

export function SuggestionCard({ s, showApplication = true }: { s: Suggestion; showApplication?: boolean }) {
  const router = useRouter();
  const [subject, setSubject] = useState(String(s.payload.subject ?? ""));
  const [bodyText, setBodyText] = useState(String(s.payload.body ?? ""));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);

  async function approve() {
    setBusy(true);
    setMsg(null);
    try {
      const edited = s.type === "follow_up" && (subject !== s.payload.subject || bodyText !== s.payload.body)
        ? { subject, body: bodyText }
        : null;
      const r = await api<{ status: string; error?: string }>(`/api/v1/suggestions/${s.id}/approve`, {
        body: { payload_hash: s.payload_hash, edited_payload: edited },
      });
      if (r.status === "failed") setMsg({ error: `Couldn't apply: ${r.error}` });
      else router.refresh();
    } catch (e) {
      setMsg({ error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    setBusy(true);
    try {
      await api(`/api/v1/suggestions/${s.id}/reject`, { body: { reason: null } });
      router.refresh();
    } catch (e) {
      setMsg({ error: (e as Error).message });
      setBusy(false);
    }
  }

  const to = s.payload.to_email ? String(s.payload.to_email) : "";
  const mailto = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyText)}`;

  return (
    <div className="card stack">
      <div className="row between">
        <div>
          <span className="ai-tag">{s.source === "llm" ? "✦ AI draft" : "✦ Suggested"}</span>{" "}
          <strong>{TITLES[s.type]}</strong>
          {showApplication && s.application_id && (
            <> · <Link href={`/applications/${s.application_id}`}>{s.company} — {s.job_title}</Link></>
          )}
        </div>
        <span className="muted small">expires {fmtDate(s.expires_at)}</span>
      </div>
      <div className="muted small"><strong>Why:</strong> {s.rationale}</div>

      {s.type === "status_change" && (
        <div>
          Move from <span className="chip">{String(s.payload.from_status)}</span> to{" "}
          <span className="chip warn">{String(s.payload.to_status)}</span>
          {s.evidence.length > 0 && <span className="muted small"> · based on {s.evidence.length} recorded {s.evidence[0].kind}(s)</span>}
        </div>
      )}

      {s.type === "follow_up" && (
        <div className="stack">
          <div className="small muted">
            To: {s.payload.to_name ? `${s.payload.to_name} ` : ""}{to ? `<${to}>` : "(no contact on file — add one on the application)"}
          </div>
          <label>Subject<input value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
          <label>Message<textarea rows={9} value={bodyText} onChange={(e) => setBodyText(e.target.value)} /></label>
          <div className="notice small">
            Nothing is sent automatically. Copy the draft or open it in your mail app, send it yourself, then click
            <strong> Mark as sent</strong> so reminders stay accurate.
          </div>
        </div>
      )}

      {s.type === "merge_duplicate" && (
        <div className="small">Keep one entry and archive the other: <code>{String(s.payload.archive_id)}</code></div>
      )}

      {msg?.error && <p className="error">{msg.error}</p>}
      <div className="row">
        {s.type === "follow_up" ? (
          <>
            <button type="button" onClick={() => navigator.clipboard.writeText(`${subject}\n\n${bodyText}`)}>Copy</button>
            <a className="btn" href={mailto}>Open in mail app</a>
            <button className="primary" disabled={busy} onClick={approve}>Mark as sent</button>
            <button className="link" disabled={busy} onClick={reject}>Discard</button>
          </>
        ) : (
          <>
            <button className="primary" disabled={busy} onClick={approve}>Approve</button>
            <button disabled={busy} onClick={reject}>Reject</button>
          </>
        )}
      </div>
    </div>
  );
}
