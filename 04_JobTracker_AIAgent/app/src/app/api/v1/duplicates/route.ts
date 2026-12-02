import { z } from "zod";
import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { checkDuplicates } from "@/domain/applications";

export const POST = route(async ({ req, user }) => {
  const input = await body(req, z.object({
    company: z.string().trim().min(1).max(200),
    title: z.string().trim().min(1).max(200),
    source_url: z.string().max(2000).nullable().optional(),
  }));
  return { duplicates: await withUser(user.id, (db) => checkDuplicates(db, input)) };
});
