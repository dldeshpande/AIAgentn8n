import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { NoteInput } from "@/lib/schemas";
import { addNote } from "@/domain/applications";

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const { body: text } = await body(req, NoteInput);
  return { note: await withUser(user.id, (db) => addNote(db, user.id, params.id, text)) };
});
