"use client";

import { useEffect } from "react";
import { TriangleAlert } from "lucide-react";
import { CardHeading, CenteredCard } from "@/components/layout/centered-card";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/** Something failed while showing a page: one white card on the page background (redesign R12) with Try again. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    // Phase 20 connects an error-reporting service; never log personal data here.
    console.error(error);
  }, [error]);

  return (
    <CenteredCard>
      <CardHeading icon={TriangleAlert} tone="accent" title={t("states.errorTitle")} intro={t("states.errorBody")} />
      <Button size="lg" className="h-11 w-full text-base" onClick={() => retry()}>{t("states.retry")}</Button>
    </CenteredCard>
  );
}
