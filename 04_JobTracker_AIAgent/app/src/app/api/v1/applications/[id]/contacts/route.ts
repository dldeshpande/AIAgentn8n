import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { ContactInput } from "@/lib/schemas";
import { addContact } from "@/domain/applications";

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const input = await body(req, ContactInput);
  return { contact: await withUser(user.id, (db) => addContact(db, user.id, params.id, input)) };
});
