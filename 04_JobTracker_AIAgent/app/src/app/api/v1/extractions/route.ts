import { z } from "zod";
import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { extractJob } from "@/ai/extract";
import { checkDuplicates } from "@/domain/applications";

export const POST = route(async ({ req, user }) => {
  const input = await body(req, z.union([
    z.object({ url: z.url({ protocol: /^https?$/ }).max(2000) }),
    z.object({ text: z.string().max(100_000) }),
  ]));
  const extraction = await extractJob(input);
  const { company, title, source_url } = extraction.fields;
  const duplicates = company && title
    ? await withUser(user.id, (db) => checkDuplicates(db, { company, title, source_url }))
    : [];
  return { extraction, duplicates };
});
