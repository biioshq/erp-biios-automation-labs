import { NextResponse } from "next/server";
import { issueFormToken } from "@/features/hr/recruitment/careers/token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET: a signed token for the public application form, fetched when the form opens. The form sends
 * it back with the application; it must be at least a few seconds and at most a day old. Public.
 */
export async function GET() {
  const token = issueFormToken();
  if (!token) {
    return NextResponse.json(
      { error: "Applications cannot be sent right now. Please try again later." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json({ token }, { headers: { "Cache-Control": "no-store" } });
}
