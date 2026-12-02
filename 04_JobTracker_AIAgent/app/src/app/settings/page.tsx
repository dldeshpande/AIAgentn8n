import { requireUser } from "@/lib/auth";
import { withUser } from "@/lib/db";
import { SettingsForm } from "@/components/SettingsForm";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const user = await requireUser();
  const { rows } = await withUser(user.id, (db) =>
    db.query("SELECT timezone, follow_up_days, stale_days, ghost_days FROM profiles WHERE user_id = $1", [user.id]));
  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <h1>Settings</h1>
      <SettingsForm initial={rows[0]} />
    </div>
  );
}
