import Link from "next/link";
import { SearchX } from "lucide-react";
import { CardHeading, CenteredCard } from "@/components/layout/centered-card";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/** Wrong address: one white card on the page background (redesign R12), with the way back to the dashboard. */
export default function NotFound() {
  return (
    <CenteredCard>
      <CardHeading icon={SearchX} title={t("states.notFoundTitle")} intro={t("states.notFoundBody")} />
      <Button asChild size="lg" className="h-11 w-full text-base">
        <Link href="/">{t("states.backHome")}</Link>
      </Button>
    </CenteredCard>
  );
}
