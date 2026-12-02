import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { EventInput } from "@/lib/schemas";
import { addEvent } from "@/domain/applications";

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const input = await body(req, EventInput);
  return { event: await withUser(user.id, (db) => addEvent(db, user.id, params.id, input)) };
});
