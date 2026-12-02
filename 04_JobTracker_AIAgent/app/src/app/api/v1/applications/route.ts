import { z } from "zod";
import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { ApplicationInput, STATUSES } from "@/lib/schemas";
import { createApplication, listApplications } from "@/domain/applications";

export const GET = route(async ({ req, user }) => {
  const sp = req.nextUrl.searchParams;
  const status = sp.get("status")?.split(",").filter(Boolean);
  const filters = z.object({
    status: z.array(z.enum(STATUSES)).optional(),
    q: z.string().max(200).optional(),
    sort: z.enum(["last_activity", "applied", "company", "created"]).optional(),
  }).parse({ status, q: sp.get("q") ?? undefined, sort: sp.get("sort") ?? undefined });
  return { applications: await withUser(user.id, (db) => listApplications(db, filters)) };
});

export const POST = route(async ({ req, user }) => {
  const { allow_duplicate, ...input } = await body(req, z.object({ allow_duplicate: z.boolean().optional() }).loose());
  const parsed = ApplicationInput.parse(input);
  const application = await withUser(user.id, (db) =>
    createApplication(db, user.id, parsed, { allowDuplicate: allow_duplicate }));
  return Response.json({ application }, { status: 201 });
});
