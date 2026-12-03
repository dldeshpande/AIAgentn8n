import { NextResponse } from "next/server";
import { groqFromEnv } from "@/server/groq";
import { parseInput, rateLimited } from "@/server/request";
import { runSearch } from "@/server/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
  if (rateLimited(ip)) {
    return NextResponse.json({ error: "Too many searches. Wait a minute and try again." }, { status: 429 });
  }
  const raw = await req.text();
  if (raw.length > 20_000) return NextResponse.json({ error: "Request too large." }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }
  const parsed = parseInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  try {
    const result = await runSearch(parsed.value, { groq: groqFromEnv() });
    return NextResponse.json(result);
  } catch (e) {
    console.error("search failed", e);
    return NextResponse.json({ error: "Search failed. Please try again." }, { status: 500 });
  }
}
