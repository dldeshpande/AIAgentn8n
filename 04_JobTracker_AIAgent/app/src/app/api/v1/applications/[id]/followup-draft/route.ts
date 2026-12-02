import { route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { draftFollowUp } from "@/ai/followup";

export const POST = route<{ id: string }>(async ({ user, params }) => ({
  suggestion: await withUser(user.id, (db) => draftFollowUp(db, user.id, params.id)),
}));
