import { body, route } from "@/lib/api";
import { withUser } from "@/lib/db";
import { StatusChange } from "@/lib/schemas";
import { changeStatus } from "@/domain/applications";

export const POST = route<{ id: string }>(async ({ req, user, params }) => {
  const { to_status, stage_order } = await body(req, StatusChange);
  return {
    application: await withUser(user.id, (db) =>
      changeStatus(db, user.id, params.id, to_status, { by: "user", stageOrder: stage_order })),
  };
});
