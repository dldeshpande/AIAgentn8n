import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, sessionCookieOptions, verifyMagicLink } from "@/lib/auth";
import { AppError } from "@/lib/db";

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  try {
    const session = await verifyMagicLink(token);
    const res = NextResponse.redirect(new URL("/", req.nextUrl.origin));
    res.cookies.set(SESSION_COOKIE, session, sessionCookieOptions());
    return res;
  } catch (err) {
    const code = err instanceof AppError ? err.code : "error";
    return NextResponse.redirect(new URL(`/login?error=${code}`, req.nextUrl.origin));
  }
}
