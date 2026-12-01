import Link from "next/link";
import { SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";

/** An opening link that does not exist (mistyped, or the opening was removed). */
export default function CareersNotFound() {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-5 py-12 text-center">
      <SearchX className="size-6 text-muted-foreground" aria-hidden />
      <h1 className="text-lg font-semibold">This opening was not found</h1>
      <p className="max-w-sm text-sm text-muted-foreground">The link may be mistyped, or the opening was removed. See the positions that are open now.</p>
      <Button asChild>
        <Link href="/careers">See open positions</Link>
      </Button>
    </div>
  );
}
