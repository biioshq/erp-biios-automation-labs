import { NextResponse, type NextRequest } from "next/server";
import { can, getCurrentUser } from "@/server/auth/session";
import { monthOf, todayIST } from "@/features/hr/server";
import { getSheets } from "@/features/hr/register/queries";
import { readSheetRequest } from "@/features/hr/register/request";
import { REGISTER_CONTENT_TYPES, registerFileName, renderRegister } from "@/features/hr/register/export";

// ExcelJS needs Node APIs.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/hr/attendance/export?month=YYYY-MM&format=xlsx|csv
 * The attendance sheet as a file, for a month, several months or any two dates, for everyone or chosen
 * people (readSheetRequest lists the choices). Needs "hr.attendance:export". Holds no salary amounts.
 * Reads only: it does not log the download anywhere.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(user, "hr.attendance:export")) {
    return NextResponse.json({ error: "You do not have permission to download the attendance register." }, { status: 403 });
  }

  const read = readSheetRequest(request.nextUrl.searchParams, monthOf(todayIST()));
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 });
  const { period, employeeIds, format, times } = read.value;

  try {
    const sheets = await getSheets(period, { employeeIds, oneTable: format === "csv" });
    if (employeeIds && !sheets.some((s) => s.rows.length)) {
      return NextResponse.json({ error: "None of these people worked here on those days. Check the dates and their joining dates." }, { status: 404 });
    }
    const body = await renderRegister(sheets, format, times);
    const fileName = registerFileName(period, sheets, format);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": REGISTER_CONTENT_TYPES[format],
        "Content-Length": String(body.byteLength),
        "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Attendance register export failed", error);
    return NextResponse.json({ error: "The register could not be generated. Try again." }, { status: 500 });
  }
}
