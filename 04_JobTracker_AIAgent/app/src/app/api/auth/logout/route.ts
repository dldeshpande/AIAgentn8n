import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, destroySession } from "@/lib/auth";
import { problem, sameOrigin } from "@/lib/api";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return problem(403, "bad_origin", "Cross-origin request refused.");
  await destroySession(req.cookies.get(SESSION_COOKIE)?.value);
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
