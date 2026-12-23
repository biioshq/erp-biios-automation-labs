import { redirect } from "next/navigation";

/** The attendance rules moved to Settings. Old links and bookmarks still work, with their year. */
export default async function OldAttendanceRulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { year } = await searchParams;
  redirect(typeof year === "string" && /^\d{4}$/.test(year) ? `/settings/attendance?year=${year}` : "/settings/attendance");
}
