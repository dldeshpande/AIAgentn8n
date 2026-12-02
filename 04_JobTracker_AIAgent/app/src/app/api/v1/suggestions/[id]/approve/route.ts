import { z } from "zod";
import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { approveSuggestion } from "@/domain/suggestions";

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const input = await body(req, z.object({
    payload_hash: z.string().length(64),
    edited_payload: z.record(z.string(), z.unknown()).nullable().optional(),
  }));
  return withUser(user.id, (db) => approveSuggestion(db, user.id, params.id, input));
});
