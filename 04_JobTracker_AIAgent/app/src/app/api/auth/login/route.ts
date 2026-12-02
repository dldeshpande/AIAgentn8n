import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requestMagicLink } from "@/lib/auth";
import { problem, sameOrigin, toResponse } from "@/lib/api";

export async function POST(req: NextRequest) {
  try {
    if (!sameOrigin(req)) return problem(403, "bad_origin", "Cross-origin request refused.");
    const { email } = z.object({ email: z.email().max(254) }).parse(await req.json());
    const { devLink } = await requestMagicLink(email.toLowerCase(), req.nextUrl.origin);
    return NextResponse.json({ ok: true, devLink });
  } catch (err) {
    return toResponse(err);
  }
}
