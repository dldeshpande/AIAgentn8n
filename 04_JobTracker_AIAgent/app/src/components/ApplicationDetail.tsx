"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, fmtDate, fmtDateTime, fromLocalInput } from "@/lib/client";
import { BOARD_COLUMNS, CLOSED_STATUSES, STATUS_LABEL, type AppStatus } from "@/lib/schemas";
import { ApplicationFields, toForm, toPayload, type FormValues } from "./ApplicationFields";
import { SuggestionCard, type Suggestion } from "./SuggestionCard";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

interface Detail {
  application: Row;
  history: Row[];
  notes: Row[];
  events: Row[];
  contacts: Row[];
  communications: Row[];
  suggestions: Suggestion[];
}

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      after?.();
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function ApplicationDetail({ detail }: { detail: Detail }) {
  const a = detail.application;
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FormValues>(() => toForm(a));

  const base = `/api/v1/applications/${a.id}`;

  const timeline = [
    ...detail.history.map((h) => ({
      at: h.changed_at, kind: "status",
      text: h.from_status
        ? `${STATUS_LABEL[h.from_status as AppStatus]} → ${STATUS_LABEL[h.to_status as AppStatus]}`
        : `Added as ${STATUS_LABEL[h.to_status as AppStatus]}`,
      by: h.changed_by === "agent_approved" ? "approved suggestion" : h.changed_by,
    })),
    ...detail.notes.map((n) => ({ at: n.created_at, kind: "note", text: n.body, by: n.created_by })),
    ...detail.communications.map((c) => ({
      at: c.occurred_at, kind: c.direction === "inbound" ? "received" : "sent",
      text: `${c.channel}${c.subject ? `: ${c.subject}` : ""}`, by: c.logged_by === "agent_approved" ? "drafted by assistant" : "",
    })),
  ].sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());

  const salary = a.salary_min || a.salary_max
    ? `${a.salary_currency ?? ""} ${Number(a.salary_min ?? a.salary_max).toLocaleString()}${a.salary_max && a.salary_max !== a.salary_min ? `–${Number(a.salary_max).toLocaleString()}` : ""}${a.salary_period ? ` / ${a.salary_period}` : ""}`
    : "—";

  return (
    <div className="stack">
      <div className="row between">
        <div>
          <div className="muted">{a.company}</div>
          <h1 style={{ marginBottom: 4 }}>{a.title}</h1>
          <div className="muted small">
            {[a.location, a.remote_type].filter(Boolean).join(" · ") || "Location not set"} · Added {fmtDate(a.saved_at)}
          </div>
        </div>
        <div className="row">
          <select
            aria-label="Stage"
            value={a.status}
            disabled={busy}
            onChange={(e) => run(() => api(`${base}/status`, { body: { to_status: e.target.value } }))}
            style={{ width: 170 }}
          >
            {[...BOARD_COLUMNS, ...CLOSED_STATUSES].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
          <button
            disabled={busy}
            onClick={() => run(() => api(`${base}/followup-draft`, { body: {} }))}
            title="Draft a follow-up email from this application's details"
          >
            ✦ Draft follow-up
          </button>
          <button onClick={() => setEditing(!editing)}>{editing ? "Cancel edit" : "Edit"}</button>
          <button
            className="danger"
            disabled={busy}
            onClick={() => {
              if (confirm("Delete this application and its notes, events and history? This can't be undone.")) {
                run(() => api(base, { method: "DELETE" }), () => router.push("/applications"));
              }
            }}
          >
            Delete
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}

      {detail.suggestions.map((s) => <SuggestionCard key={s.id} s={s} showApplication={false} />)}

      {editing ? (
        <form
          className="card stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => api(base, { method: "PATCH", body: { version: a.version, fields: toPayload(form) } }), () => setEditing(false));
          }}
        >
          <ApplicationFields value={form} onChange={setForm} />
          <div className="row"><button className="primary" disabled={busy}>Save changes</button></div>
        </form>
      ) : (
        <div className="grid two">
          <div className="stack">
            <div className="card">
              <h2>Overview</h2>
              <div className="form-grid">
                <div><div className="muted small">Applied</div>{fmtDate(a.applied_at)}</div>
                <div><div className="muted small">Deadline</div>{fmtDate(a.deadline_at)}</div>
                <div><div className="muted small">Salary</div>{salary}</div>
                <div><div className="muted small">Source</div>{a.source ?? "—"}</div>
                <div><div className="muted small">Last activity</div>{fmtDate(a.last_activity_at)}</div>
                <div>
                  <div className="muted small">Links</div>
                  {a.source_url ? <a href={a.source_url} target="_blank" rel="noopener noreferrer nofollow">Posting ↗</a> : "—"}
                  {a.application_url && a.application_url !== a.source_url && (
                    <> · <a href={a.application_url} target="_blank" rel="noopener noreferrer nofollow">Apply ↗</a></>
                  )}
                </div>
              </div>
              {a.jd_summary && <p>{a.jd_summary}</p>}
              {a.skills_required?.length > 0 && (
                <div className="row">{a.skills_required.map((s: string) => <span key={s} className="chip">{s}</span>)}</div>
              )}
              {a.skills_nice?.length > 0 && (
                <div className="row" style={{ marginTop: 6 }}>
                  <span className="muted small">Nice to have:</span>
                  {a.skills_nice.map((s: string) => <span key={s} className="chip">{s}</span>)}
                </div>
              )}
              {a.job_description && (
                <details style={{ marginTop: 10 }}>
                  <summary className="small muted">Full job description</summary>
                  <pre className="draft small">{a.job_description}</pre>
                </details>
              )}
            </div>
            <NotesAndTimeline base={base} timeline={timeline} />
          </div>
          <div className="stack">
            <Events base={base} events={detail.events} />
            <Contacts base={base} contacts={detail.contacts} />
            <LogCommunication base={base} contacts={detail.contacts} />
          </div>
        </div>
      )}
    </div>
  );
}

function NotesAndTimeline({ base, timeline }: { base: string; timeline: { at: string; kind: string; text: string; by: string }[] }) {
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  return (
    <div className="card stack">
      <h2>Timeline & notes</h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => api(`${base}/notes`, { body: { body: note } }), () => setNote(""));
        }}
      >
        <input placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1, width: "auto" }} />
        <button disabled={busy || !note.trim()}>Add</button>
      </form>
      {error && <p className="error">{error}</p>}
      <ul className="timeline">
        {timeline.map((t, i) => (
          <li key={i}>
            <span className="muted small">{fmtDateTime(t.at)}</span> · <span className="chip">{t.kind}</span> {t.text}
            {t.by && t.by !== "user" && <span className="muted small"> ({t.by})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Events({ base, events }: { base: string; events: Row[] }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ type: "interview", title: "", starts_at: "", location: "", meeting_url: "", confirmed: false });
  const { busy, error, run } = useAction();
  return (
    <div className="card stack">
      <div className="row between">
        <h2>Interviews & deadlines</h2>
        <button className="link" onClick={() => setOpen(!open)}>{open ? "Cancel" : "+ Add"}</button>
      </div>
      {events.length === 0 && !open && <p className="muted small">Nothing scheduled.</p>}
      <ul className="timeline">
        {events.map((e) => (
          <li key={e.id}>
            <strong>{fmtDateTime(e.starts_at)}</strong> · {e.type}{e.title ? ` · ${e.title}` : ""}
            {e.type === "interview" && <span className={`chip ${e.confirmed ? "ok" : "warn"}`}> {e.confirmed ? "confirmed" : "unconfirmed"}</span>}
            {e.meeting_url && <> · <a href={e.meeting_url} target="_blank" rel="noopener noreferrer">join ↗</a></>}
          </li>
        ))}
      </ul>
      {open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => api(`${base}/events`, { body: { ...v, starts_at: fromLocalInput(v.starts_at) } }), () => setOpen(false));
          }}
        >
          <select value={v.type} onChange={(e) => setV({ ...v, type: e.target.value })}>
            <option value="interview">Interview</option>
            <option value="assessment">Assessment / test</option>
            <option value="deadline">Deadline</option>
            <option value="other">Other</option>
          </select>
          <input placeholder="Title (e.g. Technical screen)" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
          <input type="datetime-local" required value={v.starts_at} onChange={(e) => setV({ ...v, starts_at: e.target.value })} />
          <input placeholder="Location" value={v.location} onChange={(e) => setV({ ...v, location: e.target.value })} />
          <input type="url" placeholder="Meeting link" value={v.meeting_url} onChange={(e) => setV({ ...v, meeting_url: e.target.value })} />
          <label className="row" style={{ flexDirection: "row", color: "var(--text)" }}>
            <input type="checkbox" style={{ width: "auto" }} checked={v.confirmed} onChange={(e) => setV({ ...v, confirmed: e.target.checked })} />
            Time confirmed with the company
          </label>
          <button className="primary" disabled={busy}>Save</button>
          {error && <p className="error">{error}</p>}
        </form>
      )}
    </div>
  );
}

function Contacts({ base, contacts }: { base: string; contacts: Row[] }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ name: "", email: "", title: "", role: "recruiter" });
  const { busy, error, run } = useAction();
  return (
    <div className="card stack">
      <div className="row between">
        <h2>Contacts</h2>
        <button className="link" onClick={() => setOpen(!open)}>{open ? "Cancel" : "+ Add"}</button>
      </div>
      {contacts.length === 0 && !open && <p className="muted small">No recruiter or hiring manager recorded.</p>}
      <ul className="timeline">
        {contacts.map((c) => (
          <li key={c.id}>
            <strong>{c.name}</strong> <span className="chip">{c.role.replace("_", " ")}</span>
            {c.title && <span className="muted small"> · {c.title}</span>}
            {c.email && <div className="small"><a href={`mailto:${c.email}`}>{c.email}</a></div>}
          </li>
        ))}
      </ul>
      {open && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => api(`${base}/contacts`, { body: v }), () => setOpen(false));
          }}
        >
          <input required placeholder="Name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          <input type="email" placeholder="Email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} />
          <input placeholder="Job title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
          <select value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}>
            <option value="recruiter">Recruiter</option>
            <option value="hiring_manager">Hiring manager</option>
            <option value="referrer">Referrer</option>
            <option value="interviewer">Interviewer</option>
            <option value="other">Other</option>
          </select>
          <button className="primary" disabled={busy}>Save</button>
          {error && <p className="error">{error}</p>}
        </form>
      )}
    </div>
  );
}

function LogCommunication({ base, contacts }: { base: string; contacts: Row[] }) {
  const [v, setV] = useState({ direction: "inbound", channel: "email", subject: "", contact_id: "" });
  const { busy, error, run } = useAction();
  return (
    <div className="card stack">
      <h2>Log a message</h2>
      <p className="muted small">Record replies you receive and messages you send — follow-up reminders use this.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => api(`${base}/communications`, { body: { ...v, contact_id: v.contact_id || null } }),
            () => setV({ ...v, subject: "" }),
          );
        }}
      >
        <div className="row">
          <select value={v.direction} onChange={(e) => setV({ ...v, direction: e.target.value })} style={{ width: "auto" }}>
            <option value="inbound">Received</option>
            <option value="outbound">Sent</option>
          </select>
          <select value={v.channel} onChange={(e) => setV({ ...v, channel: e.target.value })} style={{ width: "auto" }}>
            <option value="email">Email</option><option value="phone">Phone</option>
            <option value="linkedin">LinkedIn</option><option value="in_person">In person</option><option value="other">Other</option>
          </select>
          {contacts.length > 0 && (
            <select value={v.contact_id} onChange={(e) => setV({ ...v, contact_id: e.target.value })} style={{ width: "auto" }}>
              <option value="">Contact…</option>
              {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
        </div>
        <input placeholder="Subject / short summary" value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} />
        <button disabled={busy}>Log</button>
        {error && <p className="error">{error}</p>}
      </form>
    </div>
  );
}
