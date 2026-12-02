import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { ApplicationPatch } from "@/lib/schemas";
import { deleteApplication, getApplicationDetail, updateApplication } from "@/domain/applications";

type P = { id: string };

export const GET = route<P>(async ({ user, params }) =>
  withUser(user.id, (db) => getApplicationDetail(db, params.id)));

export const PATCH = route<P>(async ({ req, user, params }) => {
  const { version, fields } = await body(req, ApplicationPatch);
  return { application: await withUser(user.id, (db) => updateApplication(db, user.id, params.id, version, fields)) };
});

export const DELETE = route<P>(async ({ user, params }) => {
  await withUser(user.id, (db) => deleteApplication(db, params.id));
  return { ok: true };
});
