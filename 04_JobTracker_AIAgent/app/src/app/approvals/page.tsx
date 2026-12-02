import { requireUser } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { listPendingSuggestions } from "@/domain/suggestions";
import { SuggestionCard, type Suggestion } from "@/components/SuggestionCard";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage() {
  const user = await requireUser();
  const suggestions = await withUser(user.id, (db) => listPendingSuggestions(db));
  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <h1>Approvals</h1>
      <p className="muted">
        The assistant never changes an application's status or records an email as sent on its own. Everything it
        proposes waits here until you approve, edit or reject it.
      </p>
      {suggestions.length === 0 && <div className="card muted">Nothing waiting for approval.</div>}
      {suggestions.map((s) => (
        <SuggestionCard key={s.id} s={JSON.parse(JSON.stringify(s)) as Suggestion} />
      ))}
    </div>
  );
}
