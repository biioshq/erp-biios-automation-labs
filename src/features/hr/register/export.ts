import "server-only";

import ExcelJS from "exceljs";
import { COMPANY } from "@/config/company";
import { formatDateTime, round2 } from "@/lib/format";
import { dayLabel, longDayLabel, unknownLeaveCodes, weekdayName, type Register, type RegisterRow, type RegisterTone, type RegisterTotals } from "./format";
import type { SheetPeriod } from "./request";
import { weekdayOf } from "../salary/calc";
import { isCalendarMonth } from "../salary/months";

/**
 * The attendance sheet as a file. Built from getSheets, like the page, so the two always match. No
 * salary amounts.
 * - Excel: one sheet per month (or one for a short range of days), one row per person and one column
 *   per day with the code, then the totals. With months from the joining day each person has their own
 *   dates, in a line above the codes. More than one sheet starts with a summary. The day by day list,
 *   with the in and out times, is a sheet of its own when asked for.
 * - CSV: the day grid, or the day by day list.
 */

export type RegisterFormat = "xlsx" | "csv";

export const REGISTER_CONTENT_TYPES: Record<RegisterFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
};

export function registerFileName(period: SheetPeriod, sheets: Register[], format: RegisterFormat): string {
  const days = period.from === period.to ? period.from : `${period.from}-to-${period.to}`;
  return `attendance-${days}${sheets.some((s) => s.start === "joining_day") ? "-from-joining-day" : ""}.${format}`;
}

const TOTAL_HEADERS = ["Present", "Half days", "Absent", "Leave", "Late", "Not marked", "Hours worked"];

const totalsOf = ({ totals }: { totals: RegisterTotals }) => [
  totals.present,
  totals.halfDays,
  totals.absent,
  totals.leave,
  totals.late,
  totals.unmarked,
  round2(totals.workedMinutes / 60),
];

const weekdayShort = (date: string) => weekdayName(weekdayOf(date)).slice(0, 3);
/** "3 Mon" in a calendar month, "3 Nov Tue" where the days are of more than one month. */
const dayHeader = (register: Register, date: string, gap: string) => `${register.month ? Number(date.slice(8, 10)) : dayLabel(date)}${gap}${weekdayShort(date)}`;

/** Each person's totals over every sheet, in the order they first appear. */
function summaryOf(sheets: Register[]): RegisterRow[] {
  const byId = new Map<string, RegisterRow>();
  for (const row of sheets.flatMap((s) => s.rows)) {
    const seen = byId.get(row.id);
    if (!seen) {
      byId.set(row.id, { ...row, totals: { ...row.totals } });
      continue;
    }
    if (row.from < seen.from) seen.from = row.from;
    if (row.to > seen.to) seen.to = row.to;
    for (const key of Object.keys(seen.totals) as (keyof RegisterTotals)[]) seen.totals[key] += row.totals[key];
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "en-IN", { sensitivity: "base" }));
}

const ENTRY_HEADERS = ["Name", "Code", "Date", "Weekday", "Day", "Status", "Leave type", "In", "Out", "Hours worked", "Late", "Notes"];

/* CSV */

/** Text a spreadsheet would run as a formula gets a leading apostrophe. */
const safeText = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
const field = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
const line = (cells: (string | number)[]) => cells.map((c) => field(typeof c === "number" ? String(c) : c)).join(",");

function gridCsv(sheets: Register[]): string[] {
  const [first] = sheets;
  if (sheets.length === 1 && first.start !== "joining_day") {
    return [
      line(["Name", "Code", ...first.days.map((d) => dayHeader(first, d.date, " ")), ...TOTAL_HEADERS]),
      ...first.rows.map((row) => line([safeText(row.name), safeText(row.code), ...row.cells.map((c) => safeText(c.code)), ...totalsOf(row)])),
    ];
  }
  // Each person has their own dates, so the columns are the days of their month: 1 is the day in "From".
  const most = Math.max(28, ...sheets.flatMap((s) => s.rows.map((r) => r.cells.length)));
  const columns = Array.from({ length: most }, (_, i) => i);
  return [
    line(["Name", "Code", "Month", "From", "To", ...columns.map((i) => `Day ${i + 1}`), ...TOTAL_HEADERS]),
    ...sheets.flatMap((sheet) =>
      sheet.rows.map((row) => line([safeText(row.name), safeText(row.code), sheet.label, row.from, row.to, ...columns.map((i) => safeText(row.cells[i]?.code ?? "")), ...totalsOf(row)])),
    ),
  ];
}

const entriesCsv = (sheets: Register[]) => [
  line(ENTRY_HEADERS),
  ...sheets.flatMap((sheet) =>
    sheet.rows.flatMap((row) =>
      row.entries.map((e) =>
        line([safeText(row.name), safeText(row.code), e.date, weekdayShort(e.date), safeText(e.day), e.status, safeText(e.leaveType ?? ""), e.inTime ?? "", e.outTime ?? "", round2(e.workedMinutes / 60), e.late ? "Late" : "", safeText(e.notes ?? "")]),
      ),
    ),
  ),
];

function renderCsv(sheets: Register[], times: boolean): Buffer {
  const lines = times ? entriesCsv(sheets) : gridCsv(sheets);
  // A byte order mark so Excel reads names with accents correctly.
  return Buffer.concat([Buffer.from("\uFEFF", "utf8"), Buffer.from(lines.join("\r\n") + "\r\n", "utf8")]);
}

/* Excel */

const HEADER_FILL = "FF0B1929";
const OFF_FILL = "FFEEF0F3";
/** Light fills and dark text per code, close to the page's colours. */
const TONE_STYLE: Partial<Record<RegisterTone, { fill: string; font: string }>> = {
  present: { fill: "FFE3F4EA", font: "FF17663A" },
  half_day: { fill: "FFFDF0D5", font: "FF8A5A00" },
  absent: { fill: "FFFBE2E2", font: "FFA61B1B" },
  leave: { fill: "FFE0EDFB", font: "FF1D4F91" },
  holiday: { fill: "FFEDE6FB", font: "FF5B3A9E" },
  week_off: { fill: "FFE6E8EC", font: "FF4A5361" },
  off: { fill: OFF_FILL, font: "FF8A93A3" },
};
const LATE_FONT = "FFC2410C";

const solid = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

const HEADER_ROW = 6;

/** The company, title and notes above a table, and its dark header row. */
function startSheet(wb: ExcelJS.Workbook, name: string, title: string, note: string, headers: { text: string; align: "left" | "center" | "right" }[]): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name);
  ws.getCell(1, 1).value = COMPANY.name;
  ws.getCell(1, 1).font = { bold: true, size: 15 };
  ws.getCell(2, 1).value = title;
  ws.getCell(2, 1).font = { bold: true, size: 12 };
  ws.getCell(3, 1).value = note;
  ws.getCell(3, 1).font = { color: { argb: "FF1C3450" } };
  ws.getCell(4, 1).value = `Generated ${formatDateTime(new Date())} (IST)`;
  ws.getCell(4, 1).font = { size: 9, color: { argb: "FF8A93A3" } };
  const header = ws.getRow(HEADER_ROW);
  header.height = 30;
  headers.forEach(({ text, align }, i) => {
    const cell = header.getCell(i + 1);
    cell.value = text;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = solid(HEADER_FILL);
    cell.alignment = { horizontal: align, vertical: "middle", wrapText: true };
  });
  return ws;
}

const left = (text: string) => ({ text, align: "left" as const });
const center = (text: string) => ({ text, align: "center" as const });
const right = (text: string) => ({ text, align: "right" as const });

function writeTotals(row: ExcelJS.Row, firstCol: number, values: number[]) {
  values.forEach((v, i) => {
    const cell = row.getCell(firstCol + i);
    cell.value = v;
    cell.numFmt = i === TOTAL_HEADERS.length - 1 ? "0.00" : Number.isInteger(v) ? "0" : "0.0";
    cell.alignment = { horizontal: "right", vertical: "middle" };
  });
}

/** A real Excel date, which sorts and filters. */
function writeDate(cell: ExcelJS.Cell, date: string | null) {
  if (!date) return;
  cell.value = new Date(`${date}T00:00:00Z`);
  cell.numFmt = "d mmm yyyy";
  cell.alignment = { horizontal: "left", vertical: "middle" };
}

const nameWidth = (names: string[]) => names.reduce((w, n) => Math.max(w, Math.min(40, n.length + 2)), 12);

function finishSheet(ws: ExcelJS.Worksheet, lastCol: number, lastRow: number, frozenCols: number) {
  ws.views = [{ state: "frozen", xSplit: frozenCols, ySplit: HEADER_ROW }];
  ws.pageSetup = {
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}`,
    printArea: `A1:${ws.getColumn(lastCol).letter}${Math.max(lastRow, HEADER_ROW)}`,
  };
}

const peopleText = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

function addGrid(wb: ExcelJS.Workbook, register: Register, name: string) {
  const joining = register.start === "joining_day";
  const most = joining ? register.rows.reduce((m, r) => Math.max(m, r.cells.length), 28) : register.days.length;
  const lead = joining ? [left("Name"), left("Code"), left("Joined"), left("Days")] : [left("Name"), left("Code")];
  const firstDayCol = lead.length + 1;
  const firstTotalCol = firstDayCol + most;
  const lastCol = firstTotalCol + TOTAL_HEADERS.length - 1;
  const ownDays = joining && register.rows.some((r) => !register.month || !isCalendarMonth(register.month, r));
  const ws = startSheet(
    wb,
    name,
    `Attendance register, ${register.label}${ownDays ? ", from each person's joining day" : ""}`,
    `${peopleText(register.rows.length)}${register.workingDays === null ? "" : `, ${register.workingDays} working days`}${register.locked ? ". Salary finalised, attendance locked." : ""}`,
    [
      ...lead,
      ...(joining ? Array.from({ length: most }, (_, i) => center(`Day\n${i + 1}`)) : register.days.map((d) => center(dayHeader(register, d.date, "\n")))),
      ...TOTAL_HEADERS.map(right),
    ],
  );

  // With months from the joining day, a line with each person's own dates goes above their codes.
  const lines = joining ? 2 : 1;
  register.rows.forEach((row, r) => {
    const top = HEADER_ROW + 1 + r * lines;
    const codes = ws.getRow(top + lines - 1);
    const main = ws.getRow(top);
    main.getCell(1).value = row.name;
    main.getCell(2).value = row.code;
    if (joining) {
      if (row.joinDate) writeDate(main.getCell(3), row.joinDate);
      else main.getCell(3).value = "Not set";
      main.getCell(4).value = `${dayLabel(row.from)} to ${dayLabel(row.to)}`;
      for (const col of [1, 2, 3, 4, ...TOTAL_HEADERS.map((_, i) => firstTotalCol + i)]) ws.mergeCells(top, col, top + 1, col);
      for (const col of [1, 2, 3, 4]) main.getCell(col).alignment = { vertical: "middle", horizontal: "left" };
    }
    row.cells.forEach((c, i) => {
      const cell = codes.getCell(firstDayCol + i);
      cell.value = c.code || null;
      cell.alignment = { horizontal: "center" };
      const style = TONE_STYLE[c.tone];
      const off = c.kind !== "working";
      if (style) cell.fill = solid(style.fill);
      else if (off) cell.fill = solid(OFF_FILL);
      if (style || c.late) cell.font = { bold: c.tone !== "off", color: { argb: c.late ? LATE_FONT : (style?.font ?? "FF000000") } };
      if (c.late) cell.note = "Late arrival";
      if (joining) {
        const date = main.getCell(firstDayCol + i);
        date.value = `${dayLabel(c.date)}\n${weekdayShort(c.date)}`;
        date.font = { size: 8, color: { argb: "FF6B7483" } };
        date.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        if (off) date.fill = solid(OFF_FILL);
      }
    });
    if (joining) main.height = 24;
    writeTotals(main, firstTotalCol, totalsOf(row));
  });

  // The legend under the table.
  let r = HEADER_ROW + register.rows.length * lines + 2;
  const legend = [
    "P Present, HD Half day, A Absent, H Holiday, WO Weekly off, L Leave (type not given).",
    register.leaveTypes.length ? `Leave codes: ${register.leaveTypes.map((t) => `${t.code} ${t.name}`).join(", ")}.` : "No leave types are set in the attendance rules.",
    "Orange text with a note: late arrival. Blank: not marked, still to come, or not employed on that day.",
    "Leave counts a half day of leave as half a day. Hours worked come from the in and out times.",
  ];
  const otherCodes = unknownLeaveCodes(register);
  if (otherCodes.length) legend.splice(2, 0, `Leave codes no longer in the attendance rules: ${otherCodes.join(", ")}.`);
  const sameMonth = register.month !== null && !joining;
  if (register.holidays.length) legend.push(`Holidays: ${register.holidays.map((h) => `${sameMonth ? Number(h.date.slice(8, 10)) : dayLabel(h.date)} ${h.name}`).join(", ")}.`);
  for (const text of legend) {
    ws.getCell(r, 1).value = text;
    ws.getCell(r, 1).font = { size: 9, color: { argb: "FF4A5361" } };
    r += 1;
  }

  ws.getColumn(1).width = nameWidth(register.rows.map((row) => row.name));
  ws.getColumn(2).width = 10;
  if (joining) {
    ws.getColumn(3).width = 12;
    ws.getColumn(4).width = 17;
  }
  for (let c = firstDayCol; c < firstTotalCol; c++) ws.getColumn(c).width = sameMonth ? 5 : 7;
  TOTAL_HEADERS.forEach((h, i) => (ws.getColumn(firstTotalCol + i).width = Math.max(8, h.length + 2)));
  finishSheet(ws, lastCol, r - 1, 2);
}

function addSummary(wb: ExcelJS.Workbook, sheets: Register[], label: string) {
  const people = summaryOf(sheets);
  const lead = [left("Name"), left("Code"), left("Designation"), left("Joined"), left("From"), left("To")];
  const ws = startSheet(wb, "Summary", `Attendance summary, ${label}`, `${peopleText(people.length)}. Each person's totals over every sheet of this file.`, [...lead, ...TOTAL_HEADERS.map(right)]);
  people.forEach((p, i) => {
    const row = ws.getRow(HEADER_ROW + 1 + i);
    row.getCell(1).value = p.name;
    row.getCell(2).value = p.code;
    row.getCell(3).value = p.designation;
    if (p.joinDate) writeDate(row.getCell(4), p.joinDate);
    else row.getCell(4).value = "Not set";
    // The days this person was here: not before they joined, nor after they left.
    writeDate(row.getCell(5), p.joinDate && p.joinDate > p.from ? p.joinDate : p.from);
    writeDate(row.getCell(6), p.exitDate && p.exitDate < p.to ? p.exitDate : p.to);
    writeTotals(row, lead.length + 1, totalsOf(p));
  });
  [nameWidth(people.map((p) => p.name)), 10, 22, 12, 12, 12, ...TOTAL_HEADERS.map((h) => Math.max(9, h.length + 2))].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const lastCol = lead.length + TOTAL_HEADERS.length;
  if (people.length) ws.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: HEADER_ROW + people.length, column: lastCol } };
  finishSheet(ws, lastCol, HEADER_ROW + people.length, 1);
}

function addEntries(wb: ExcelJS.Workbook, sheets: Register[], label: string) {
  const ws = startSheet(wb, "Day by day", `Attendance day by day, ${label}`, "One line per person and day, with the in and out times.", ENTRY_HEADERS.map((h) => (h === "Hours worked" ? right(h) : left(h))));
  let r = HEADER_ROW;
  const names: string[] = [];
  for (const row of sheets.flatMap((s) => s.rows)) {
    names.push(row.name);
    for (const e of row.entries) {
      const excelRow = ws.getRow(++r);
      excelRow.getCell(1).value = row.name;
      excelRow.getCell(2).value = row.code;
      writeDate(excelRow.getCell(3), e.date);
      excelRow.getCell(4).value = weekdayShort(e.date);
      excelRow.getCell(5).value = e.day;
      excelRow.getCell(6).value = e.status;
      excelRow.getCell(7).value = e.leaveType;
      excelRow.getCell(8).value = e.inTime;
      excelRow.getCell(9).value = e.outTime;
      excelRow.getCell(10).value = round2(e.workedMinutes / 60);
      excelRow.getCell(10).numFmt = "0.00";
      excelRow.getCell(11).value = e.late ? "Late" : null;
      excelRow.getCell(12).value = e.notes;
    }
  }
  [nameWidth(names), 10, 13, 10, 20, 13, 11, 8, 8, 13, 8, 40].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  if (r > HEADER_ROW) ws.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: r, column: ENTRY_HEADERS.length } };
  finishSheet(ws, ENTRY_HEADERS.length, r, 1);
}

async function renderXlsx(sheets: Register[], times: boolean): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = COMPANY.name;
  wb.created = new Date();
  const [first] = sheets;
  const last = sheets[sheets.length - 1];
  const label = sheets.length === 1 ? first.label : first.month && last.month ? `${first.label} to ${last.label}` : `${longDayLabel(first.from)} to ${longDayLabel(last.to)}`;
  wb.title = `Attendance register, ${label}`;

  if (sheets.length > 1) addSummary(wb, sheets, label);
  // The ends of a longer range can be part of a month, so those sheets are named by their month too.
  for (const sheet of sheets) addGrid(wb, sheet, sheet.month || sheets.length === 1 ? sheet.label.slice(0, 28) : `${dayLabel(sheet.from)} to ${longDayLabel(sheet.to)}`.slice(0, 28));
  if (times) addEntries(wb, sheets, label);

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export async function renderRegister(sheets: Register[], format: RegisterFormat, times: boolean): Promise<Buffer> {
  return format === "csv" ? renderCsv(sheets, times) : renderXlsx(sheets, times);
}
