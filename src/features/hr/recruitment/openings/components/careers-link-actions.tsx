"use client";

import { ExternalLink, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { careersUrl, copyLink } from "./copy-link";

/** Header buttons for the general careers page (every open opening, plus a general application). */
export function CareersLinkActions() {
  return (
    <>
      <Button variant="outline" onClick={() => copyLink(careersUrl())}>
        <Link2 /> Copy careers page link
      </Button>
      <Button variant="outline" asChild>
        <a href="/careers" target="_blank" rel="noopener noreferrer">
          <ExternalLink /> Open careers page
        </a>
      </Button>
    </>
  );
}
