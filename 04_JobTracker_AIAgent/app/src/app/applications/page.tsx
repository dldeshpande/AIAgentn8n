import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { STATUSES, STATUS_LABEL, type AppStatus } from "@/lib/schemas";
import { listApplications } from "@/domain/applications";

export const dynamic = "force-dynamic";

const fmt = (d: Date | null) => (d ? d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
const salary = (a: { salary_min: string | null; salary_max: string | null; salary_currency: string | null; salary_period: string | null }) => {
  if (!a.salary_min && !a.salary_max) return "—";
  const n = (v: string | null) => (v ? Number(v).toLocaleString() : "?");
  const range = a.salary_min === a.salary_max ? n(a.salary_min) : `${n(a.salary_min)}–${n(a.salary_max)}`;
  return `${a.salary_currency ?? ""} ${range}${a.salary_period ? ` / ${a.salary_period}` : ""}`.trim();
};

export default async function ApplicationsList({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; sort?: string }>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const status = (sp.status?.split(",").filter((s) => (STATUSES as readonly string[]).includes(s)) ?? []) as AppStatus[];
  const sort = (["last_activity", "applied", "company", "created"] as const).find((s) => s === sp.sort) ?? "last_activity";
  const apps = await withUser(user.id, (db) => listApplications(db, { status, q: sp.q?.slice(0, 200), sort }));

  return (
    <>
      <div className="row between">
        <h1>Applications</h1>
        <Link href="/applications/new" className="btn primary">+ Add job</Link>
      </div>
      <form className="row card" style={{ marginBottom: 16 }}>
        <input name="q" placeholder="Search company, title, location" defaultValue={sp.q ?? ""} style={{ maxWidth: 320 }} />
        <select name="status" defaultValue={sp.status ?? ""} style={{ maxWidth: 180 }}>
          <option value="">All stages</option>
          {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select name="sort" defaultValue={sort} style={{ maxWidth: 200 }}>
          <option value="last_activity">Recent activity</option>
          <option value="applied">Applied date</option>
          <option value="company">Company</option>
          <option value="created">Recently added</option>
        </select>
        <button>Filter</button>
      </form>
      <div className="card table-wrap">
        {apps.length === 0 ? (
          <p className="muted">No applications match.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Company</th><th>Title</th><th>Stage</th><th>Applied</th><th>Last activity</th>
                <th>Next event</th><th>Salary</th><th>Source</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((a) => (
                <tr key={a.id}>
                  <td><strong>{a.company}</strong></td>
                  <td><Link href={`/applications/${a.id}`}>{a.title}</Link>
                    {a.location && <div className="muted small">{a.location}{a.remote_type ? ` · ${a.remote_type}` : ""}</div>}
                  </td>
                  <td><span className="chip">{STATUS_LABEL[a.status]}</span></td>
                  <td>{fmt(a.applied_at)}</td>
                  <td>{fmt(a.last_activity_at)}</td>
                  <td>{fmt(a.next_event_at ?? null)}</td>
                  <td>{salary(a)}</td>
                  <td>{a.source ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="muted small">{apps.length} shown</p>
    </>
  );
}
