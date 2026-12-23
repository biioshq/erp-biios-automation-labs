import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Page, PageHeader, Section } from "@/components/shared/page";
import { EmptyState } from "@/components/shared/empty-state";
import { NoAccess } from "@/components/shared/no-access";
import { formatNumber } from "@/lib/format";
import { can, requireUser } from "@/server/auth/session";
import { PeriodNav } from "@/features/hr/components/period-nav";
import { monthInput } from "@/features/hr/schemas";
import { getMonthStarts, monthOf, todayIST } from "@/features/hr/server";
import { monthStartIn } from "@/features/hr/salary/months";
import { addMonths } from "@/features/hr/salary/calc";
import { monthLabel } from "@/features/hr/register/format";
import { getRegister, sheetPeople } from "@/features/hr/register/queries";
import { RegisterGrid } from "@/features/hr/register/components/register-grid";
import { RegisterLegend } from "@/features/hr/register/components/register-legend";
import { MonthStartToggle } from "@/features/hr/register/components/month-start-toggle";
import { SheetDownload } from "@/features/hr/register/components/sheet-download";

export const metadata: Metadata = { title: "Monthly register" };

/** The month from ?month=YYYY-MM, or this month when it is missing or not a sensible month. */
function pickMonth(value: string | string[] | undefined, fallback: string): string {
  const parsed = monthInput.safeParse(Array.isArray(value) ? value[0] : value);
  if (!parsed.success) return fallback;
  const year = Number(parsed.data.slice(0, 4));
  return year >= 2000 && year <= 2100 ? parsed.data : fallback;
}

export default async function RegisterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Every page checks the session itself: client navigations can skip the layout's check.
  const user = await requireUser();
  if (!can(user, "hr.attendance:view")) return <NoAccess eyebrow="HR" title="Monthly register" />;

  const sp = await searchParams;
  const thisMonth = monthOf(todayIST());
  const month = pickMonth(sp.month, thisMonth);
  // As the salary month is set, unless the other way to start a month was picked.
  const monthStarts = await getMonthStarts();
  const own = monthStartIn(month, monthStarts);
  const start = sp.start === "first" || sp.start === "joining_day" ? sp.start : own;
  const canExport = can(user, "hr.attendance:export");
  const [register, everyone] = await Promise.all([getRegister(month, start), canExport ? sheetPeople() : Promise.resolve([])]);
  const people = register.rows.length;
  const joining = register.start === "joining_day";
  const noJoinDate = joining ? register.rows.filter((r) => !r.joinDate).map((r) => r.name) : [];

  return (
    <Page>
      <PageHeader
        eyebrow="HR"
        title="Monthly register"
        description={
          joining
            ? "Everyone's attendance for the month, from the day each person joined. Select a day to open it on the daily sheet."
            : "Everyone's attendance for the month, one column a day. Select a day to open it on the daily sheet."
        }
        actions={canExport ? <SheetDownload key={`${month}-${start}`} month={month} thisMonth={thisMonth} start={start} people={everyone} /> : null}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodNav
          kind="month"
          value={month}
          prev={addMonths(month, -1)}
          next={month < thisMonth ? addMonths(month, 1) : null}
          label={register.label}
          todayValue={thisMonth}
        />
        <MonthStartToggle month={month} start={start} />
      </div>

      {start !== own ? (
        <p className="text-sm text-muted-foreground">
          The salary for {register.label} is worked out from {own === "joining_day" ? "each person's joining day" : "the 1st to the last day"}, so its totals can differ from this view.
        </p>
      ) : null}
      {start === "first" && own === "first" && monthStartIn(addMonths(month, -1), monthStarts) === "joining_day" ? (
        <p className="text-sm text-muted-foreground">
          Months started on the joining day until {monthLabel(addMonths(month, -1))}, so for some people the first days of {register.label} belong to the salary of the month before.
        </p>
      ) : null}
      {noJoinDate.length ? (
        <p className="text-sm text-muted-foreground">
          No joining date is set for {noJoinDate.length > 4 ? `${noJoinDate.slice(0, 4).join(", ")} and ${noJoinDate.length - 4} more` : noJoinDate.join(", ")}, so their month runs from the 1st.
        </p>
      ) : null}

      {register.locked ? (
        <Alert className="border-info/40 bg-info/5">
          <Lock className="text-info" />
          <AlertTitle>{register.label} is finalised</AlertTitle>
          <AlertDescription>
            The salary for this month is final, so its attendance is locked. To change a day, reopen the month on the Salary tab first.
          </AlertDescription>
        </Alert>
      ) : null}

      {people ? (
        <>
          <Section
            title={register.label}
            description={`${formatNumber(people)} ${people === 1 ? "person" : "people"}${register.workingDays === null ? ", each from their joining day" : `, ${formatNumber(register.workingDays)} working ${register.workingDays === 1 ? "day" : "days"}`}`}
            contentClassName="p-0"
          >
            <RegisterGrid register={register} />
          </Section>
          <Section title="Legend">
            <RegisterLegend register={register} />
          </Section>
        </>
      ) : (
        <EmptyState
          icon={CalendarDays}
          title={`Nobody was employed in ${register.label}`}
          description="The register lists everyone on the Employees page who worked here on at least one day of the month. Check their join and exit dates if someone is missing."
          action={
            can(user, "finance.employees:view") ? (
              <Button asChild variant="outline">
                <Link href="/finance/employees">Open employees</Link>
              </Button>
            ) : null
          }
        />
      )}
    </Page>
  );
}
