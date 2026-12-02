import { body, route } from "@/lib/api";
import { AppError, withUser } from "@/lib/db";
import { TaskAction } from "@/lib/schemas";

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const { action, snooze_days } = await body(req, TaskAction);
  const { rowCount } = await withUser(user.id, (db) =>
    action === "snooze"
      ? db.query(
          "UPDATE tasks SET snoozed_until = now() + make_interval(days => $2), updated_at = now() WHERE id = $1 AND status = 'open'",
          [params.id, snooze_days ?? 3])
      : db.query("UPDATE tasks SET status = $2, updated_at = now() WHERE id = $1 AND status = 'open'",
          [params.id, action === "done" ? "done" : "dismissed"]));
  if (!rowCount) throw new AppError(404, "not_found", "Task not found or already closed");
  return { ok: true };
});
