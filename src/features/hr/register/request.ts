/**
 * What an attendance sheet download holds, read from its web address. Client-safe: the download window
 * checks its choices with the same function the server uses.
 */
import { dateInput, objectId } from "@/lib/zod";
import { monthInput } from "../schemas";
import { addMonths } from "../salary/calc";
import { daysBetween, type MonthStart } from "../salary/months";

export const MAX_MONTHS = 12;
export const MAX_DAYS = 366;

export type SheetPeriod =
  | { kind: "months"; from: string; to: string; /** Null: as the salary month is set. */ start: MonthStart | null }
  | { kind: "dates"; from: string; to: string };

export type SheetRequest = {
  period: SheetPeriod;
  /** Null: everyone. */
  employeeIds: string[] | null;
  format: "xlsx" | "csv";
  /** Excel: adds the day by day list as a sheet. CSV: the file is that list instead of the day grid. */
  times: boolean;
};

type Result = { ok: true; value: SheetRequest } | { ok: false; error: string };
const no = (error: string): Result => ({ ok: false, error });
const sensible = (date: string) => date >= "2000" && date < "2101";

/**
 * ?month=2026-11 (with &toMonth=2027-01 for several months, &start=first|joining_day), or
 * ?from=2026-11-10&to=2026-12-20. Also &employee=<id> (repeated), &times=1 and &format=xlsx|csv.
 */
export function readSheetRequest(params: URLSearchParams, thisMonth: string): Result {
  const format = params.get("format") ?? "xlsx";
  if (format !== "xlsx" && format !== "csv") return no("The format must be xlsx or csv.");
  const ids = params.getAll("employee");
  if (ids.length > 1000 || ids.some((id) => !objectId.safeParse(id).success)) return no("Pick the people again.");
  const rest = { employeeIds: ids.length ? [...new Set(ids)] : null, format, times: params.get("times") === "1" } as const;

  if (params.has("from") || params.has("to")) {
    const from = dateInput.safeParse(params.get("from") ?? "");
    const to = dateInput.safeParse(params.get("to") ?? "");
    if (!from.success || !to.success || !sensible(from.data) || !sensible(to.data)) return no("Pick the first and the last day.");
    if (to.data < from.data) return no("The last day is before the first day.");
    if (daysBetween(from.data, to.data) > MAX_DAYS) return no(`Pick at most ${MAX_DAYS} days at a time.`);
    return { ok: true, value: { period: { kind: "dates", from: from.data, to: to.data }, ...rest } };
  }

  const month = monthInput.safeParse(params.get("month") ?? thisMonth);
  const last = monthInput.safeParse(params.get("toMonth") ?? params.get("month") ?? thisMonth);
  if (!month.success || !last.success) return no("Pick a month, like 2026-11.");
  if (last.data < month.data) return no("The last month is before the first month.");
  if (last.data > addMonths(month.data, MAX_MONTHS - 1)) return no(`Pick at most ${MAX_MONTHS} months at a time.`);
  const start = params.get("start");
  if (start !== null && start !== "first" && start !== "joining_day") return no("Pick how each month starts.");
  return { ok: true, value: { period: { kind: "months", from: month.data, to: last.data, start }, ...rest } };
}
