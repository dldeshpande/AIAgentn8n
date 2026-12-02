import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { CommunicationInput } from "@/lib/schemas";
import { logCommunication } from "@/domain/applications";

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const input = await body(req, CommunicationInput);
  return { communication: await withUser(user.id, (db) => logCommunication(db, user.id, params.id, input)) };
});
