import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { AppError, withUser } from "@/lib/db";
import { getApplicationDetail } from "@/domain/applications";
import { ApplicationDetail } from "@/components/ApplicationDetail";

export const dynamic = "force-dynamic";

export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  try {
    const detail = await withUser(user.id, (db) => getApplicationDetail(db, id));
    return <ApplicationDetail detail={JSON.parse(JSON.stringify(detail))} />;
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    throw err;
  }
}
