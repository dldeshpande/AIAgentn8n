import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { BOARD_COLUMNS, STATUS_LABEL } from "@/lib/schemas";
import { pipelineCounts, upcomingEvents } from "@/domain/applications";
import { attentionQueue, runRulesForUser } from "@/domain/rulesEngine";
import { listPendingSuggestions } from "@/domain/suggestions";
import { AttentionList } from "@/components/AttentionList";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const user = await requireUser();
  const data = await withUser(user.id, async (db) => {
    await runRulesForUser(db, user.id);
    const [attention, counts, events, suggestions, responses] = await Promise.all([
      attentionQueue(db),
      pipelineCounts(db),
      upcomingEvents(db, 7),
      listPendingSuggestions(db),
      db.query<{ applied: string; responded: string }>(
        `SELECT count(*) FILTER (WHERE applied_at IS NOT NULL) AS applied,
                count(*) FILTER (WHERE applied_at IS NOT NULL AND (
                  status IN ('screening','interviewing','offer','accepted','declined','rejected')
                  OR EXISTS (SELECT 1 FROM communications m WHERE m.application_id = a.id AND m.direction = 'inbound'))) AS responded
           FROM applications a
          WHERE NOT archived AND applied_at > now() - interval '90 days'`),
    ]);
    return { attention, counts, events, suggestions, responses: responses.rows[0] };
  });

  const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
  const applied = Number(data.responses.applied);
  const rate = applied ? Math.round((Number(data.responses.responded) / applied) * 100) : null;

  return (
    <div className="grid two">
      <section className="stack">
        <div className="card">
          <div className="row between">
            <h2>Needs your attention ({data.attention.length})</h2>
            <span className="muted small">Ranked by urgency · reminders come from your follow-up settings</span>
          </div>
          {total === 0 ? (
            <div className="notice">
              No applications yet. <Link href="/applications/new">Add your first job</Link> — paste a job
              description or link and the details are filled in for you.
            </div>
          ) : (
            <AttentionList items={JSON.parse(JSON.stringify(data.attention))} />
          )}
        </div>
      </section>

      <aside className="stack">
        <div className="card">
          <h2>Pipeline</h2>
          <div className="funnel">
            {BOARD_COLUMNS.map((s) => (
              <Link key={s} href={`/applications?status=${s}`}>
                <div>
                  <div className="stat">{data.counts[s] ?? 0}</div>
                  <div className="muted small">{STATUS_LABEL[s]}</div>
                </div>
              </Link>
            ))}
          </div>
          <p className="muted small" style={{ marginTop: 12 }}>
            Response rate (last 90 days): <strong>{rate === null ? "—" : `${rate}%`}</strong>
            {applied > 0 && ` of ${applied} applications`}
          </p>
        </div>

        <div className="card">
          <h2>Next 7 days</h2>
          {data.events.length === 0 ? (
            <p className="muted">No interviews, assessments or deadlines scheduled.</p>
          ) : (
            <ul className="timeline">
              {data.events.map((e) => (
                <li key={e.id}>
                  <strong>{new Date(e.starts_at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</strong>{" "}
                  · {e.type} · <Link href={`/applications/${e.application_id}`}>{e.company} — {e.title}</Link>
                  {e.type === "interview" && !e.confirmed && <span className="chip warn"> unconfirmed</span>}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <div className="row between">
            <h2>Waiting for your approval</h2>
            <Link href="/approvals" className="small">Review all</Link>
          </div>
          {data.suggestions.length === 0 ? (
            <p className="muted">Nothing to approve.</p>
          ) : (
            <ul className="timeline">
              {data.suggestions.slice(0, 4).map((s) => (
                <li key={s.id}>
                  <span className="ai-tag">✦ </span>
                  {s.type === "follow_up" ? "Follow-up draft" : s.type === "status_change" ? `Mark as ${s.payload.to_status}` : s.type}
                  {" · "}{s.company} — {s.job_title}
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
