/**
 * Salary from attendance. Pure and client-safe: the salary page, its export, the breakdown dialog
 * and the finalised snapshot all use this one function, so they always agree.
 *
 * How a month works out (HrRules in ../constants):
 * - Days before the join date or after the exit date are not paid and do not count.
 * - Weekly offs and holidays are paid, also when someone is marked absent on one. A month in which no
 *   working day was paid pays nothing for its off days either, unless the person worked on one. A working day is paid when present, on paid leave within
 *   the yearly allowance, or marked as a holiday / weekly off. Half a day is paid for a half day;
 *   the other half is paid only when it was paid leave. A half day worked on a weekly off or
 *   holiday is paid in full (the rest is the off day), uses no leave, and its hours are overtime.
 * - Hours are the time between in and out less the break (rules.breakMinutes) on days longer than a half day.
 * - Absent, unpaid leave and paid leave beyond the allowance are loss of pay (LOP), and so is
 *   leave with a code the rules do not know (with a warning). So are late arrivals on full days,
 *   half a day for every `lateMarksPerHalfDay` of them, when that rule is on; leaving early counts
 *   with them when `countEarlyLeaving` is on.
 * - A working day nobody marked counts as the rules say (present by default). Days still to come
 *   this month count as paid, so the current month shows what it will be if nothing changes.
 * - Salary earned = monthly salary × payable days ÷ base days (days in the month, 30, or working
 *   days, by the salary basis). On fixed 30 days, a part month is its share of 30. Overtime,
 *   bonuses and deductions are added on top.
 * - A month is the calendar month, or the person's own month from their joining day (`period`, worked
 *   out in ./months). A month of more than one part (only when the setting changes) is the sum of its
 *   parts, each at its own daily rate; late arrivals are counted over the whole month.
 */
import { round2 } from "@/lib/format";
import type { AttendanceStatus, HrRules, LeaveType, SalaryBasis } from "../constants";

export type CalcMark = {
  /** "YYYY-MM-DD" */
  date: string;
  status: AttendanceStatus;
  leaveType?: string | null;
  inTime?: string | null;
  outTime?: string | null;
};

export type CalcEmployee = {
  id: string;
  name: string;
  code: string;
  designation?: string | null;
  monthlySalary: number;
  /** "YYYY-MM-DD" or null */
  joinDate: string | null;
  exitDate: string | null;
};

export type CalcHoliday = { date: string; name: string };

export type LeaveOpeningDays = { used: number; extra: number };

/** Days paid at one daily rate: `from` to `to`, a share of the full month `span`. */
export type SalaryPart = { from: string; to: string; span: { from: string; to: string } };
/** The days a salary month covers for one person. */
export type SalaryPeriod = { from: string; to: string; parts: SalaryPart[] };

export type CalcInput = {
  /** "YYYY-MM" */
  month: string;
  /** The days the month covers for this person. Left out: the calendar month. */
  period?: SalaryPeriod | null;
  employee: CalcEmployee;
  /** This employee's marks in the month (others are ignored). */
  marks: CalcMark[];
  rules: HrRules;
  holidays: CalcHoliday[];
  /** Leave days of each type (by code) used earlier in the leave year of the month's first day, before this month. */
  leaveUsedBefore?: Record<string, number>;
  /** Leave used before the system had it, and extra (carried forward) days, by type code, for this leave year. */
  leaveOpening?: Record<string, LeaveOpeningDays>;
  /** The same for the next leave year, for a month from a joining day that runs into it. */
  nextLeaveOpening?: Record<string, LeaveOpeningDays>;
  adjustment?: { additions: number; deductions: number; note?: string | null } | null;
  /** "YYYY-MM-DD", today in India. Days after it are still to come. */
  today: string;
};

export type DayKind = "working" | "week_off" | "holiday";

export type SalaryDay = {
  date: string;
  kind: DayKind;
  holidayName: string | null;
  /** What the day counted as. */
  status: AttendanceStatus | "unmarked" | "upcoming" | "not_employed";
  leaveType: string | null;
  inTime: string | null;
  outTime: string | null;
  workedMinutes: number;
  late: boolean;
  /** Left before the office end, when the rules count that. Missing on months finalised before the rule existed. */
  early?: boolean;
  overtimeMinutes: number;
  /** Paid share of the day: 0, 0.5 or 1. */
  paid: number;
  /** Loss of pay share of the day: 0, 0.5 or 1. */
  unpaid: number;
  /** Why a day was not paid, when it is not obvious ("Casual leave beyond the yearly allowance"). */
  note: string | null;
};

export type SalaryLine = {
  employeeId: string;
  name: string;
  code: string;
  designation: string | null;
  month: string;
  /** The days the month covered, when it was not the calendar month. */
  period?: { from: string; to: string };
  /** What each part of the month paid, when it had more than one. */
  parts?: { from: string; to: string; days: number; payable: number; lop: number; baseDays: number; earned: number; overtimeMinutes: number; overtimePay: number }[];
  monthlySalary: number;
  basis: SalaryBasis;
  /** The divisor: days in the month, 30, or working days in the month. */
  baseDays: number;
  days: {
    inMonth: number;
    /** Days the person was employed in the month. */
    employed: number;
    working: number;
    weekOffs: number;
    holidays: number;
    present: number;
    halfDays: number;
    absent: number;
    leavePaid: number;
    leaveUnpaid: number;
    /** Working days up to today that nobody marked. */
    unmarked: number;
    /** Working days after today not marked yet (current month only). */
    upcoming: number;
    late: number;
    /** Days left early, when the rules count them. Missing on months finalised before the rule existed. */
    early?: number;
    /** Days of pay lost to late arrivals (and leaving early, when counted). */
    lateDeduction: number;
    /** Every day of lost pay: absent, unpaid leave, unpaid halves, late arrivals, unmarked days when they count as absent. */
    lop: number;
    /** The days paid for, as used in the formula. */
    payable: number;
  };
  leaveByType: { code: string; name: string; days: number; paidDays: number }[];
  workedMinutes: number;
  overtimeMinutes: number;
  perDay: number;
  earned: number;
  overtimePay: number;
  additions: number;
  deductions: number;
  adjustmentNote: string | null;
  net: number;
  warnings: string[];
  breakdown: SalaryDay[];
};

/* Small helpers, also used by the pages. */

const pad = (n: number) => String(n).padStart(2, "0");

/** "09:30" → 570. Null for anything that is not a valid time. */
export function toMinutes(time: string | null | undefined): number | null {
  if (!time || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

/** Minutes between in and out; an out time before the in time ends on the next day. 0 without both. */
export function workedMinutes(inTime: string | null | undefined, outTime: string | null | undefined): number {
  const a = toMinutes(inTime);
  const b = toMinutes(outTime);
  if (a === null || b === null) return 0;
  return b >= a ? b - a : b + 24 * 60 - a;
}

/**
 * Minutes that count as worked: the time between in and out less the break. The break comes off only
 * the part past a half day, so a half day without lunch keeps its hours.
 */
export function countedMinutes(inTime: string | null | undefined, outTime: string | null | undefined, rules: Pick<HrRules, "breakMinutes" | "halfDayHours">): number {
  const span = workedMinutes(inTime, outTime);
  const half = rules.halfDayHours * 60;
  return span <= half ? span : Math.max(half, span - (rules.breakMinutes || 0));
}

/** "7h 05m" for 425 minutes; "" for 0. */
export function formatMinutes(minutes: number): string {
  if (!minutes) return "";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h}h ${pad(m)}m` : `${m}m`;
}

/** The in time in minutes from the midnight the shift started on: on a night shift, 00:30 is 24:30. */
function arrival(inTime: string | null | undefined, rules: Pick<HrRules, "workStart" | "workEnd">): number | null {
  const t = toMinutes(inTime);
  const start = toMinutes(rules.workStart);
  const end = toMinutes(rules.workEnd);
  if (t === null || start === null) return null;
  return end !== null && end < start && t < end ? t + 24 * 60 : t;
}

/** An arrival after the start time plus the grace minutes. */
export function isLate(inTime: string | null | undefined, rules: Pick<HrRules, "workStart" | "workEnd" | "graceMinutes">): boolean {
  const t = arrival(inTime, rules);
  const start = toMinutes(rules.workStart);
  return t !== null && start !== null && t > start + (rules.graceMinutes || 0);
}

/** Left more than the grace minutes before the office end. Always false unless the rules count leaving early. */
export function isEarly(inTime: string | null | undefined, outTime: string | null | undefined, rules: Pick<HrRules, "workStart" | "workEnd" | "graceMinutes" | "countEarlyLeaving">): boolean {
  const from = arrival(inTime, rules);
  const start = toMinutes(rules.workStart);
  const end = toMinutes(rules.workEnd);
  if (!rules.countEarlyLeaving || from === null || start === null || end === null || toMinutes(outTime) === null) return false;
  return from + workedMinutes(inTime, outTime) < (end < start ? end + 24 * 60 : end) - (rules.graceMinutes || 0);
}

/** Both times are there and add up to less than a half day. */
export function isShort(inTime: string | null | undefined, outTime: string | null | undefined, rules: Pick<HrRules, "halfDayHours" | "breakMinutes">): boolean {
  if (toMinutes(inTime) === null || toMinutes(outTime) === null) return false;
  return countedMinutes(inTime, outTime, rules) < rules.halfDayHours * 60;
}

/** The status the times suggest: present for a full day's hours, half day for half, null otherwise. */
export function suggestStatus(inTime: string | null | undefined, outTime: string | null | undefined, rules: Pick<HrRules, "fullDayHours" | "halfDayHours" | "breakMinutes">): "present" | "half_day" | null {
  const worked = countedMinutes(inTime, outTime, rules);
  if (!worked) return null;
  if (worked >= rules.fullDayHours * 60) return "present";
  if (worked >= rules.halfDayHours * 60) return "half_day";
  return null;
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Every day of a month: ["2026-11-01", ...]. */
export function monthDates(month: string): string[] {
  return Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${pad(i + 1)}`);
}

/** Every day from `from` to `to`, both included. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(to);
  for (let t = Date.parse(from); t <= end; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** 0 (Sunday) to 6 (Saturday) for "YYYY-MM-DD". */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Working day, weekly off or holiday, by the rules and the holiday list. */
export function dayKind(date: string, rules: Pick<HrRules, "weeklyOffs" | "offSaturdays">, holidays: Map<string, string>): { kind: DayKind; holidayName: string | null } {
  const holidayName = holidays.get(date);
  if (holidayName !== undefined) return { kind: "holiday", holidayName };
  const weekday = weekdayOf(date);
  if (rules.weeklyOffs.includes(weekday)) return { kind: "week_off", holidayName: null };
  if (weekday === 6 && rules.offSaturdays.includes(Math.ceil(Number(date.slice(8, 10)) / 7))) return { kind: "week_off", holidayName: null };
  return { kind: "working", holidayName: null };
}

/** "YYYY-MM" of the first month of the leave year that holds `month`. */
export function leaveYearStart(month: string, startMonth: number): string {
  const [y, m] = month.split("-").map(Number);
  const start = Math.min(12, Math.max(1, Math.round(startMonth) || 1));
  return `${m >= start ? y : y - 1}-${pad(start)}`;
}

/** The leave year as a label: "2026" for a January year, "2026-27" for an April year. */
export function leaveYearLabel(month: string, startMonth: number): string {
  const first = leaveYearStart(month, startMonth);
  const y = Number(first.slice(0, 4));
  return startMonth <= 1 ? String(y) : `${y}-${String(y + 1).slice(2)}`;
}

/** "YYYY-MM" plus n months. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function leaveTypeOf(rules: Pick<HrRules, "leaveTypes">, code: string | null | undefined): LeaveType | null {
  if (!code) return null;
  return rules.leaveTypes.find((t) => t.code === code.toUpperCase()) ?? null;
}

/**
 * Days of a leave type one person may take as paid in the leave year that starts in `yearStart`
 * ("YYYY-MM"); null means no limit. With `prorate`, someone who joined during the year gets the
 * share of the months from the join month on, to the nearest half day. `extra` is added on top.
 */
export function leaveAllowance(type: Pick<LeaveType, "yearlyQuota" | "prorate">, joinDate: string | null, yearStart: string, extra = 0): number | null {
  if (type.yearlyQuota === null) return null;
  let quota = type.yearlyQuota;
  const joinMonth = joinDate?.slice(0, 7);
  if (type.prorate && joinMonth && joinMonth > yearStart) {
    const [y, m] = yearStart.split("-").map(Number);
    const [jy, jm] = joinMonth.split("-").map(Number);
    const months = Math.max(0, 12 - ((jy - y) * 12 + jm - m));
    quota = Math.round(((quota * months) / 12) * 2) / 2;
  }
  return quota + extra;
}

/** Leave days a mark uses: a leave day 1, a half day of leave 0.5. A half day on a weekly off or holiday uses none: the rest is the off day. */
export function leaveUnits(mark: { status: string; leaveType?: string | null }, kind: DayKind): number {
  if (mark.status === "leave") return 1;
  return mark.status === "half_day" && mark.leaveType && kind === "working" ? 0.5 : 0;
}

/* The calculation. */

export function calcSalary(input: CalcInput): SalaryLine {
  const { month, employee, rules, today } = input;
  const calendarMonth = { from: `${month}-01`, to: `${month}-${pad(daysInMonth(month))}` };
  const period: SalaryPeriod = input.period ?? { ...calendarMonth, parts: [{ ...calendarMonth, span: calendarMonth }] };
  const holidays = new Map(input.holidays.map((h) => [h.date, h.name]));
  const marks = new Map(input.marks.filter((m) => m.date >= period.from && m.date <= period.to).map((m) => [m.date, m]));
  const used: Record<string, number> = { ...(input.leaveUsedBefore ?? {}) };
  let opening = input.leaveOpening;
  for (const [code, o] of Object.entries(opening ?? {})) used[code] = (used[code] ?? 0) + o.used;
  let yearStart = leaveYearStart(period.from.slice(0, 7), rules.leaveYearStartMonth);
  const leaveRows = new Map<string, { code: string; name: string; days: number; paidDays: number }>();
  const warnings: string[] = [];
  /** Leave codes on marks that the rules do not know ("" for leave without a type), with their days. */
  const unknownLeave = new Map<string, number>();
  const monthly = Math.max(0, Number(employee.monthlySalary) || 0);

  /** Splits `units` of leave of one type into paid and unpaid, against the yearly allowance. */
  const takeLeave = (code: string | null | undefined, units: number): { paid: number; unpaid: number; note: string | null } => {
    const type = leaveTypeOf(rules, code);
    const key = (code ?? "").toUpperCase() || "?";
    const row = leaveRows.get(key) ?? { code: key, name: type?.name ?? (code ? `${code} (not in the rules)` : "Leave, type not given"), days: 0, paidDays: 0 };
    leaveRows.set(key, row);
    row.days += units;
    if (!type) unknownLeave.set(code ? key : "", (unknownLeave.get(code ? key : "") ?? 0) + units);
    if (!type) return { paid: 0, unpaid: units, note: code ? `Leave type ${code} is not in the attendance rules, so it is not paid` : "Leave without a type is not paid" };
    const before = used[type.code] ?? 0;
    used[type.code] = before + units;
    if (!type.paid) return { paid: 0, unpaid: units, note: null };
    const allowance = leaveAllowance(type, employee.joinDate, yearStart, opening?.[type.code]?.extra);
    if (allowance === null) {
      row.paidDays += units;
      return { paid: units, unpaid: 0, note: null };
    }
    const left = Math.max(0, allowance - before);
    const paid = Math.min(units, left);
    row.paidDays += paid;
    return { paid, unpaid: units - paid, note: paid < units ? `${type.name} beyond the yearly allowance of ${allowance} days` : null };
  };

  const d = {
    inMonth: 0, employed: 0, working: 0, weekOffs: 0, holidays: 0, present: 0, halfDays: 0, absent: 0,
    leavePaid: 0, leaveUnpaid: 0, unmarked: 0, upcoming: 0, late: 0, early: 0, lateDeduction: 0, lop: 0, payable: 0,
  };
  /** What the pay of each part is worked out from. */
  const parts = period.parts.map((part) => {
    const span = datesBetween(part.span.from, part.span.to);
    return {
      ...part,
      spanDays: span.length,
      spanWorking: span.filter((date) => dayKind(date, rules, holidays).kind === "working").length,
      days: 0, employed: 0, employedWorking: 0, paid: 0, unpaid: 0, unpaidWorking: 0, overtime: 0,
    };
  });
  let employedWorking = 0;
  let paidTotal = 0;
  let paidWorking = 0;
  let workedOffDay = false;
  let offDayLeave = 0;
  let shortDays = 0;
  let noOutTime = 0;
  let worked = 0;
  let overtime = 0;
  const breakdown: SalaryDay[] = [];

  for (const part of parts) for (const date of datesBetween(part.from, part.to)) {
    // A month from a joining day can run into the next leave year, whose allowances start again.
    const year = leaveYearStart(date.slice(0, 7), rules.leaveYearStartMonth);
    if (year !== yearStart) {
      yearStart = year;
      opening = input.nextLeaveOpening;
      for (const code of Object.keys(used)) delete used[code];
      for (const [code, o] of Object.entries(opening ?? {})) used[code] = o.used;
    }
    d.inMonth++;
    part.days++;
    const { kind, holidayName } = dayKind(date, rules, holidays);
    if (kind === "working") d.working++;
    else if (kind === "week_off") d.weekOffs++;
    else d.holidays++;

    const employed = (!employee.joinDate || date >= employee.joinDate) && (!employee.exitDate || date <= employee.exitDate);
    const mark = marks.get(date) ?? null;
    const day: SalaryDay = {
      date, kind, holidayName, status: "not_employed", leaveType: mark?.leaveType ?? null,
      inTime: mark?.inTime ?? null, outTime: mark?.outTime ?? null, workedMinutes: 0, late: false, overtimeMinutes: 0, paid: 0, unpaid: 0, note: null,
    };
    breakdown.push(day);
    if (!employed) continue;
    d.employed++;
    part.employed++;
    if (kind === "working") {
      employedWorking++;
      part.employedWorking++;
    }

    if (!mark) {
      if (date > today) {
        day.status = "upcoming";
        day.paid = 1;
        if (kind === "working") d.upcoming++;
      } else if (kind !== "working") {
        day.status = kind;
        day.paid = 1;
      } else {
        day.status = "unmarked";
        d.unmarked++;
        if (rules.unmarkedDays === "unpaid") {
          day.unpaid = 1;
          day.note = "Not marked, counted as absent by the rules";
        } else day.paid = 1;
      }
    } else {
      day.status = mark.status;
      day.workedMinutes = mark.status === "present" || mark.status === "half_day" ? countedMinutes(mark.inTime, mark.outTime, rules) : 0;
      worked += day.workedMinutes;
      switch (mark.status) {
        case "present":
          day.paid = 1;
          d.present++;
          break;
        case "half_day": {
          d.halfDays++;
          day.paid = 0.5;
          if (mark.leaveType && kind === "working") {
            const leave = takeLeave(mark.leaveType, 0.5);
            day.paid += leave.paid;
            day.unpaid = leave.unpaid;
            day.note = leave.note;
            d.leavePaid += leave.paid;
            d.leaveUnpaid += leave.unpaid;
          } else if (kind === "working") day.unpaid = 0.5;
          // Half a day worked on a weekly off or holiday: the rest of the day is the paid off day.
          else day.paid = 1;
          break;
        }
        case "absent":
          if (kind === "working") {
            d.absent++;
            day.unpaid = 1;
          } else {
            day.paid = 1;
            day.note = "Marked absent on a day off, which is paid";
          }
          break;
        case "leave": {
          const leave = takeLeave(mark.leaveType, 1);
          if (kind !== "working") offDayLeave++;
          day.paid = leave.paid;
          day.unpaid = leave.unpaid;
          day.note = leave.note;
          d.leavePaid += leave.paid;
          d.leaveUnpaid += leave.unpaid;
          break;
        }
        case "holiday":
        case "week_off":
          day.paid = 1;
          break;
      }
      // Only a full day can be late: a half day already costs the missing half, often the morning.
      if (mark.status === "present" && kind === "working" && isLate(mark.inTime, rules)) {
        day.late = true;
        d.late++;
      }
      if (mark.status === "present" && kind === "working") {
        if (isEarly(mark.inTime, mark.outTime, rules)) {
          day.early = true;
          d.early++;
        }
        if (isShort(mark.inTime, mark.outTime, rules)) shortDays++;
        if (mark.inTime && !mark.outTime && date < today) noOutTime++;
      }
      if (kind !== "working" && (mark.status === "present" || mark.status === "half_day")) workedOffDay = true;
      // Overtime: hours past a full day on a working day, every hour worked on a weekly off or holiday.
      if (mark.status === "present" || mark.status === "half_day") {
        day.overtimeMinutes = kind === "working" ? (mark.status === "present" ? Math.max(0, day.workedMinutes - rules.fullDayHours * 60) : 0) : day.workedMinutes;
        overtime += day.overtimeMinutes;
        part.overtime += day.overtimeMinutes;
      }
    }
    part.paid += day.paid;
    part.unpaid += day.unpaid;
    paidTotal += day.paid;
    if (kind === "working") {
      part.unpaidWorking += day.unpaid;
      paidWorking += day.paid;
    }
  }

  d.lateDeduction = rules.lateMarksPerHalfDay > 0 ? Math.floor((d.late + d.early) / rules.lateMarksPerHalfDay) * 0.5 : 0;

  // Weekly offs and holidays alone do not earn pay, unless the person worked on one.
  const nothingPaid = paidTotal === 0 || (employedWorking > 0 && paidWorking === 0 && !workedOffDay);
  let withheld = false;

  // Payable days and the divisor of each part, by the salary basis, before late arrivals.
  const beforeLate = parts.map((part) => {
    let baseDays: number;
    let payable: number;
    let lop: number;
    if (rules.salaryBasis === "working_days") {
      baseDays = part.spanWorking;
      payable = part.employedWorking - part.unpaidWorking;
      lop = part.unpaidWorking;
    } else if (rules.salaryBasis === "fixed_30") {
      baseDays = 30;
      // A full month is 30 days. A part month is its share of 30 (17 of 31 days is 16.45), so a day
      // outside employment costs about one day in every month: never nothing (a 31-day month) and
      // never three (February). Each unpaid day then costs one day in 30.
      const employedDays = part.employed === part.spanDays ? 30 : (part.employed * 30) / part.spanDays;
      payable = employedDays - part.unpaid;
      lop = part.unpaid;
    } else {
      baseDays = part.spanDays;
      payable = part.employed - part.unpaid;
      lop = part.unpaid;
    }
    // Nothing paid (every employed day unpaid) earns nothing, also on fixed_30 in a short month.
    payable = Math.min(baseDays, Math.max(0, payable));
    if (payable > 0 && (nothingPaid || part.paid === 0)) {
      if (nothingPaid) withheld = true;
      lop += payable;
      payable = 0;
    }
    return { ...part, baseDays, payable, lop };
  });

  // Late arrivals come off the last part, and off the one before it when nothing is left to pay there.
  let lateDays = d.lateDeduction;
  for (let i = beforeLate.length - 1; i >= 0; i--) {
    const part = beforeLate[i];
    const taken = i === 0 ? lateDays : Math.min(lateDays, part.payable);
    part.payable = Math.max(0, part.payable - taken);
    part.lop += taken;
    lateDays -= taken;
  }

  const paidParts = beforeLate.map(({ baseDays, payable, lop, ...part }) => {
    d.lop += lop;
    d.payable += payable;
    const hourly = rules.fullDayHours > 0 && baseDays > 0 ? monthly / baseDays / rules.fullDayHours : 0;
    return {
      from: part.from,
      to: part.to,
      days: part.days,
      payable,
      lop,
      baseDays,
      earned: baseDays > 0 ? round2((monthly * payable) / baseDays) : 0,
      overtimeMinutes: part.overtime,
      overtimePay: rules.overtimeRate > 0 ? round2((part.overtime / 60) * hourly * rules.overtimeRate) : 0,
    };
  });
  if (withheld && paidTotal > 0) warnings.push("No working day was paid, so weekly offs and holidays are not paid either.");

  // The month's own daily rate is the last part's: the parts before it are days left over by a switch.
  const { baseDays } = paidParts[paidParts.length - 1];
  const perDay = baseDays > 0 ? monthly / baseDays : 0;
  const earned = round2(paidParts.reduce((sum, p) => sum + p.earned, 0));
  const overtimePay = round2(paidParts.reduce((sum, p) => sum + p.overtimePay, 0));
  const additions = round2(Math.max(0, input.adjustment?.additions ?? 0));
  const deductions = round2(Math.max(0, input.adjustment?.deductions ?? 0));
  const gross = round2(earned + overtimePay + additions - deductions);
  const net = Math.max(0, gross);

  if (!monthly) warnings.push("No monthly salary is set for this person on the Employees page.");
  if (baseDays === 0) warnings.push("This month has no working days under the rules, so no salary is worked out.");
  if (d.unmarked) warnings.push(`${d.unmarked} working ${d.unmarked === 1 ? "day was" : "days were"} not marked and ${rules.unmarkedDays === "unpaid" ? "counted as absent" : "counted as present"}.`);
  const dayText = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  if (shortDays) warnings.push(`${dayText(shortDays)} marked present with less than ${rules.halfDayHours} hours of work, paid in full.`);
  if (noOutTime) warnings.push(`${dayText(noOutTime)} with an in time but no out time, so no hours are counted.`);
  if (offDayLeave) warnings.push(`${dayText(offDayLeave)} of leave on a weekly off or holiday, counted as leave.`);
  for (const [code, days] of unknownLeave) {
    const count = `${days} ${days === 1 ? "day" : "days"}`;
    warnings.push(code ? `${count} of leave type ${code}, which is not in the attendance rules, ${days === 1 ? "is" : "are"} not paid.` : `${count} of leave without a type ${days === 1 ? "is" : "are"} not paid.`);
  }
  if (gross < 0) warnings.push("Deductions are more than the salary, so it is shown as zero.");

  return {
    employeeId: employee.id,
    name: employee.name,
    code: employee.code,
    designation: employee.designation ?? null,
    month,
    ...(input.period ? { period: { from: period.from, to: period.to } } : {}),
    ...(paidParts.length > 1 ? { parts: paidParts } : {}),
    monthlySalary: monthly,
    basis: rules.salaryBasis,
    baseDays,
    days: d,
    leaveByType: [...leaveRows.values()],
    workedMinutes: worked,
    overtimeMinutes: overtime,
    perDay: round2(perDay),
    earned,
    overtimePay,
    additions,
    deductions,
    adjustmentNote: input.adjustment?.note ?? null,
    net,
    warnings,
    breakdown,
  };
}
