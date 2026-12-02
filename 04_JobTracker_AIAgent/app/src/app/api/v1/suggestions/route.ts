import { route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { listPendingSuggestions } from "@/domain/suggestions";

export const GET = route(async ({ user }) => ({
  suggestions: await withUser(user.id, (db) => listPendingSuggestions(db)),
}));
