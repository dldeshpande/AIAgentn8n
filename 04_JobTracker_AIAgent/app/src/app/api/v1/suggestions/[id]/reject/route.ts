import { z } from "zod";
import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { rejectSuggestion } from "@/domain/suggestions";

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const { reason } = await body(req, z.object({ reason: z.string().max(500).nullable().optional() }));
  await withUser(user.id, (db) => rejectSuggestion(db, params.id, reason ?? null));
  return { ok: true };
});
