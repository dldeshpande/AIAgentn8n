import { requireUser } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { listApplications } from "@/domain/applications";
import { Board } from "@/components/Board";

export const dynamic = "force-dynamic";

export default async function BoardPage() {
  const user = await requireUser();
  const apps = await withUser(user.id, (db) => listApplications(db, { sort: "last_activity" }));
  const cards = apps.map((a) => ({
    id: a.id, company: a.company, title: a.title, status: a.status, stage_order: a.stage_order,
    applied_at: a.applied_at?.toISOString() ?? null, deadline_at: a.deadline_at?.toISOString() ?? null,
    last_activity_at: a.last_activity_at.toISOString(), next_event_at: a.next_event_at?.toISOString() ?? null,
    location: a.location, source: a.source,
  }));
  return (
    <>
      <h1>Board</h1>
      <Board initial={cards} />
    </>
  );
}
