import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { ProfilePatch } from "@/lib/schemas";

export const GET = route(async ({ user }) => ({
  profile: (await withUser(user.id, (db) => db.query("SELECT * FROM profiles WHERE user_id = $1", [user.id]))).rows[0],
}));

export const PATCH = route(async ({ req, user }) => {
  const patch = await body(req, ProfilePatch);
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (!entries.length) return { ok: true };
  const sets = entries.map(([k], i) => `${k} = $${i + 2}`).join(", ");
  const { rows } = await withUser(user.id, (db) =>
    db.query(`UPDATE profiles SET ${sets} WHERE user_id = $1 RETURNING *`, [user.id, ...entries.map(([, v]) => v)]));
  return { profile: rows[0] };
});
