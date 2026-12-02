import { route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { attentionQueue, runRulesForUser } from "@/domain/rulesEngine";

export const GET = route(async ({ user }) =>
  withUser(user.id, async (db) => {
    await runRulesForUser(db, user.id);
    return { items: await attentionQueue(db) };
  }));
