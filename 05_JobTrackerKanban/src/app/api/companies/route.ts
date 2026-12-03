import { NextResponse } from "next/server";
import { DEFAULT_COMPANIES } from "@/server/companies";

export const dynamic = "force-dynamic";

/** Default company list, plus whether AI ranking is switched on (never the key itself). */
export function GET() {
  return NextResponse.json({ companies: DEFAULT_COMPANIES, aiEnabled: Boolean(process.env.GROQ_API_KEY?.trim()) });
}
