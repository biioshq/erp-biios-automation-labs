import { NextResponse, type NextRequest } from "next/server";
import { Types } from "mongoose";
import { can, getCurrentUser } from "@/server/auth/session";
import { audit } from "@/server/audit";
import { toDateInput } from "@/lib/dates";
import { formatNumber } from "@/lib/format";
import { parseCandidateParams } from "@/features/hr/recruitment/list/queries";
import {
  CANDIDATE_EXPORT_CONTENT_TYPES,
  candidateExportFileName,
  loadCandidateExport,
  renderCandidateExport,
  type CandidateExportFormat,
} from "@/features/hr/recruitment/list/export";
import type { CandidateListParams } from "@/features/hr/recruitment/list/types";

// ExcelJS needs Node APIs.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Which filters were on, by name only: the search text and the chosen values hold personal data. */
function activeFilters(params: CandidateListParams): string[] {
  const keys: string[] = [];
  if (params.q) keys.push("search");
  keys.push(...Object.keys(params.filters));
  if (params.from || params.to) keys.push("application date");
  if (params.ifrom || params.ito) keys.push("interview date");
  if (params.view !== "active") keys.push(`view ${params.view}`);
  return keys;
}

/**
 * GET /api/hr/candidates/export?format=xlsx|csv&<the list's filters>
 * The candidates list as a file, with the same filters and order as the page (no paging, at most
 * 5,000 rows). Needs "hr.candidates:export". Each download is written to the audit trail.
 */
export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(user, "hr.candidates:export")) {
    return NextResponse.json({ error: "You do not have permission to export candidates." }, { status: 403 });
  }

  const search = request.nextUrl.searchParams;
  const formatParam = search.get("format") ?? "xlsx";
  if (formatParam !== "xlsx" && formatParam !== "csv") return NextResponse.json({ error: "The format must be xlsx or csv." }, { status: 400 });
  const format: CandidateExportFormat = formatParam;

  const sp: Record<string, string> = {};
  search.forEach((value, key) => {
    if (!(key in sp)) sp[key] = value;
  });
  const params = parseCandidateParams(sp);
  const filters = activeFilters(params);

  try {
    const now = new Date();
    const data = await loadCandidateExport(params, now);
    const count = data.rows.length;
    const summary = `${formatNumber(count)} ${count === 1 ? "candidate" : "candidates"}${filters.length ? `, filtered by ${filters.join(", ")}` : ""}`;
    const body = await renderCandidateExport(data, format, summary);
    const fileName = candidateExportFileName(toDateInput(now), format);

    await audit({
      action: "exported",
      entity: { type: "candidate_list", id: new Types.ObjectId(), label: "Candidate list" },
      actor: { id: user.id, name: user.name },
      note: `${count} candidates, ${format.toUpperCase()}${data.truncated ? " (cut at the limit)" : ""}${filters.length ? `. Filters: ${filters.join(", ")}` : ""}`,
    });

    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": CANDIDATE_EXPORT_CONTENT_TYPES[format],
        "Content-Length": String(body.byteLength),
        "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Candidates export failed", error);
    return NextResponse.json({ error: "The export could not be generated. Try again." }, { status: 500 });
  }
}
