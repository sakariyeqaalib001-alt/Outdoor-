"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Checks for new messages every 20 seconds while the page is open and visible (W6). */
export function AutoRefresh({ seconds = 20 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}
