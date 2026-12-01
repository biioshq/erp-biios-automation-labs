import type { Metadata } from "next";
import Link from "next/link";
import { BiiosLockup } from "@/components/brand/logo";
import { COMPANY } from "@/config/company";

export const metadata: Metadata = {
  title: { absolute: `Careers at ${COMPANY.name}`, template: "%s · Careers at Biios" },
  description: `Open positions at ${COMPANY.name} and how to apply.`,
};

/**
 * The public careers pages: no sign-in, no app shell. The evening navy band with the lockup (as on
 * the sign-in page) over a light page that follows the theme.
 */
export default function CareersLayout({ children }: LayoutProps<"/careers">) {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="relative overflow-hidden bg-[#0b1929] text-[#f4ede3]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/house-hero-lamplight.webp" alt="" className="absolute inset-0 h-full w-full object-cover object-[60%_center] opacity-60" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgb(11_25_41/0.95)_0%,rgb(11_25_41/0.8)_55%,rgb(11_25_41/0.6)_100%)]" />
        <div className="relative mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-5 sm:px-8">
          <Link href="/careers" aria-label={`${COMPANY.name} careers`} className="rounded-sm focus-visible:ring-2 focus-visible:ring-[#f4ede3]/60 focus-visible:outline-none">
            <BiiosLockup ground="dark" height={30} />
          </Link>
          <p className="text-[12px] font-medium tracking-[0.14em] text-[#b5ada3] uppercase">Careers</p>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-3xl min-w-0 flex-1 flex-col px-5 py-6 sm:px-8 sm:py-10">{children}</main>
      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-1 px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <p>{COMPANY.name}</p>
          <p>Modular automation solutions</p>
        </div>
      </footer>
    </div>
  );
}
