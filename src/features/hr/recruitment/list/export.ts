import "server-only";

import ExcelJS from "exceljs";
import type { Types } from "mongoose";
import { COMPANY } from "@/config/company";
import { connectDB } from "@/server/db";
import { Candidate, type CandidateDoc } from "@/server/models";
import { formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { AVAILABILITY, CANDIDATE_STATUSES } from "@/lib/recruitment";
import { nextInterviewOf } from "../server";
import { candidateQuery, candidateSortStages, latestApplicationsOf } from "./queries";
import type { CandidateListParams } from "./types";

/**
 * The candidates list as a file: the same filter and order as the page, no paging, at most
 * EXPORT_LIMIT rows. Anonymised candidates are named "Anonymised candidate" with no contact details.
 */

export type CandidateExportFormat = "xlsx" | "csv";

export const EXPORT_LIMIT = 5000;

export const CANDIDATE_EXPORT_CONTENT_TYPES: Record<CandidateExportFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
};

/** candidates-2026-12-01.csv, dated in India. */
export const candidateExportFileName = (today: string, format: CandidateExportFormat) => `candidates-${today}.${format}`;

type Kind = "text" | "date" | "datetime" | "number";
type Column = { header: string; kind: Kind; width: number };

const COLUMNS: Column[] = [
  { header: "Candidate ID", kind: "text", width: 12 },
  { header: "Name", kind: "text", width: 26 },
  { header: "Email", kind: "text", width: 28 },
  { header: "Phone", kind: "text", width: 16 },
  { header: "Location", kind: "text", width: 16 },
  { header: "Latest position", kind: "text", width: 24 },
  { header: "Department", kind: "text", width: 18 },
  { header: "Status", kind: "text", width: 20 },
  { header: "All positions", kind: "text", width: 32 },
  { header: "Applied on", kind: "date", width: 13 },
  { header: "Applications", kind: "number", width: 12 },
  { header: "Next interview", kind: "datetime", width: 19 },
  { header: "Availability", kind: "text", width: 18 },
  { header: "Notice period", kind: "text", width: 14 },
  { header: "Expected joining", kind: "date", width: 15 },
  { header: "Last contacted", kind: "datetime", width: 19 },
  { header: "Next follow-up", kind: "date", width: 14 },
  { header: "Future openings consent", kind: "text", width: 14 },
  { header: "Archived", kind: "text", width: 10 },
  { header: "Last updated", kind: "datetime", width: 19 },
];

type Cell = string | number | Date | null;

export type CandidateExport = {
  rows: Cell[][];
  /** More candidates matched than EXPORT_LIMIT. */
  truncated: boolean;
};

const statusLabel = (v: string | null | undefined) => CANDIDATE_STATUSES.find((s) => s.value === v)?.label ?? (v ?? "");
const availabilityLabel = (v: string | null | undefined) => AVAILABILITY.find((a) => a.value === v)?.label ?? "";
const dateOf = (v: Date | string | null | undefined) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

type ExportDoc = Pick<
  CandidateDoc,
  | "_id"
  | "code"
  | "name"
  | "email"
  | "phone"
  | "location"
  | "latestApplication"
  | "currentStatus"
  | "positions"
  | "applicationsCount"
  | "lastAppliedAt"
  | "pendingInterviewDates"
  | "availability"
  | "noticePeriod"
  | "expectedJoiningDate"
  | "lastContactedAt"
  | "nextFollowUpAt"
  | "archivedAt"
  | "anonymisedAt"
  | "lastActivityAt"
> & { consent?: { futureConsideration?: boolean | null } | null };

/** Reads the candidates the list shows for these filters, in its order, as export rows. */
export async function loadCandidateExport(params: CandidateListParams, now: Date = new Date()): Promise<CandidateExport> {
  await connectDB();
  const docs = await Candidate.aggregate<ExportDoc>([
    { $match: candidateQuery(params, now) },
    ...candidateSortStages(params.sortBy, now),
    // One more than the limit, to know whether the file is cut short.
    { $limit: EXPORT_LIMIT + 1 },
    {
      $project: {
        code: 1,
        name: 1,
        email: 1,
        phone: 1,
        location: 1,
        latestApplication: 1,
        currentStatus: 1,
        positions: 1,
        applicationsCount: 1,
        lastAppliedAt: 1,
        pendingInterviewDates: 1,
        availability: 1,
        noticePeriod: 1,
        expectedJoiningDate: 1,
        lastContactedAt: 1,
        nextFollowUpAt: 1,
        "consent.futureConsideration": 1,
        archivedAt: 1,
        anonymisedAt: 1,
        lastActivityAt: 1,
      },
    },
  ]);
  const truncated = docs.length > EXPORT_LIMIT;
  const kept = truncated ? docs.slice(0, EXPORT_LIMIT) : docs;
  const latest = await latestApplicationsOf(kept.map((d) => d.latestApplication as Types.ObjectId | undefined));

  const rows = kept.map((d): Cell[] => {
    const anonymised = Boolean(d.anonymisedAt);
    const app = d.latestApplication ? latest.get(String(d.latestApplication)) : undefined;
    const next = nextInterviewOf(d.pendingInterviewDates as Date[] | undefined, now);
    return [
      d.code,
      anonymised ? "Anonymised candidate" : d.name,
      anonymised ? null : (d.email ?? null),
      anonymised ? null : (d.phone ?? null),
      anonymised ? null : (d.location ?? null),
      app?.position ?? d.positions?.[0] ?? null,
      app?.department ?? null,
      statusLabel(app?.status ?? d.currentStatus),
      (d.positions ?? []).join("; ") || null,
      dateOf(d.lastAppliedAt),
      d.applicationsCount ?? 0,
      next && next >= now ? next : null,
      availabilityLabel(d.availability) || null,
      anonymised ? null : (d.noticePeriod ?? null),
      dateOf(d.expectedJoiningDate),
      dateOf(d.lastContactedAt),
      dateOf(d.nextFollowUpAt),
      d.consent?.futureConsideration ? "Yes" : "No",
      d.archivedAt ? "Yes" : "No",
      dateOf(d.lastActivityAt),
    ];
  });
  return { rows, truncated };
}

const cutNote = `Only the first ${formatNumber(EXPORT_LIMIT)} candidates are included. Narrow the filters to export the rest.`;

/* CSV */

/** Text a spreadsheet would run as a formula gets a leading apostrophe. */
const safeText = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
const field = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

function csvCell(value: Cell, kind: Kind): string {
  if (value === null || value === "") return "";
  if (value instanceof Date) return field(kind === "datetime" ? formatDateTime(value) : formatDate(value));
  if (typeof value === "number") return String(value);
  return field(safeText(value));
}

function renderCsv(data: CandidateExport): Buffer {
  const lines = [
    COLUMNS.map((c) => field(c.header)).join(","),
    ...data.rows.map((row) => row.map((v, i) => csvCell(v, COLUMNS[i].kind)).join(",")),
  ];
  if (data.truncated) lines.push(field(cutNote));
  // A byte order mark so Excel reads names with accents correctly.
  return Buffer.concat([Buffer.from("﻿", "utf8"), Buffer.from(lines.join("\r\n") + "\r\n", "utf8")]);
}

/* Excel */

const HEADER_FILL = "FF0B1929";
const IST_OFFSET_MS = 330 * 60_000;
/** Excel has no time zones: a moment is written as its India wall-clock time. */
const excelDate = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS);

async function renderXlsx(data: CandidateExport, summary: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = COMPANY.name;
  wb.created = new Date();
  wb.title = "Candidates";
  const ws = wb.addWorksheet("Candidates");

  ws.getCell(1, 1).value = COMPANY.name;
  ws.getCell(1, 1).font = { bold: true, size: 15 };
  ws.getCell(2, 1).value = "Candidates";
  ws.getCell(2, 1).font = { bold: true, size: 12 };
  ws.getCell(3, 1).value = summary;
  ws.getCell(3, 1).font = { color: { argb: "FF1C3450" } };
  ws.getCell(4, 1).value = data.truncated ? `${cutNote} Generated ${formatDateTime(new Date())} (IST)` : `Generated ${formatDateTime(new Date())} (IST)`;
  ws.getCell(4, 1).font = { size: 9, color: { argb: data.truncated ? "FFA61B1B" : "FF8A93A3" } };

  const headerRow = 6;
  const header = ws.getRow(headerRow);
  header.height = 30;
  COLUMNS.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
    cell.alignment = { horizontal: c.kind === "number" ? "right" : "left", vertical: "middle", wrapText: true };
  });

  data.rows.forEach((row, r) => {
    const excelRow = ws.getRow(headerRow + 1 + r);
    row.forEach((v, i) => {
      const cell = excelRow.getCell(i + 1);
      const kind = COLUMNS[i].kind;
      if (v instanceof Date) {
        cell.value = excelDate(v);
        cell.numFmt = kind === "datetime" ? "dd mmm yyyy hh:mm" : "dd mmm yyyy";
      } else {
        cell.value = v === "" ? null : v;
      }
      if (kind === "number") cell.alignment = { horizontal: "right" };
    });
  });

  COLUMNS.forEach((c, i) => (ws.getColumn(i + 1).width = c.width));
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: headerRow }];
  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: COLUMNS.length } };

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

/** The file. `summary` is a line under the title in Excel (what was filtered). */
export async function renderCandidateExport(data: CandidateExport, format: CandidateExportFormat, summary: string): Promise<Buffer> {
  return format === "csv" ? renderCsv(data) : renderXlsx(data, summary);
}
