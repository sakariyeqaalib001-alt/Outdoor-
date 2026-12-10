import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import { formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { Panel } from "@/components/panel";
import { businessMonth, formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { monthStart, recentMonths } from "@/lib/sales";
import { can, getAccess } from "@/server/auth/access";
import { listFollowUps, refreshFollowUps } from "@/server/follow-up/queries";
import { FollowUpFilter } from "./follow-up-filter";
import { countRows, FollowUpTable, FollowUpTotals } from "./follow-up-table";
import { FollowUpShell } from "./follow-up-shell";

export const metadata: Metadata = { title: t("nav.followUp") };

type Search = Promise<Record<string, string | string[] | undefined>>;
const SHOW = ["open", "done", "all"] as const;
type Show = (typeof SHOW)[number];

/**
 * Due list (FR-FUP-01…05): customers whose sale was last month are due this month. Opening the page creates any
 * due items not created yet (safe to repeat). Past months stay open to record late outcomes; "All months" lists
 * every month together (D-44).
 */
async function DueList({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const current = businessMonth(new Date());
  const months = recentMonths(current, 12);
  const month = params.month === "all" ? "all" : typeof params.month === "string" && months.includes(params.month) ? params.month : current;
  const show: Show = typeof params.show === "string" && (SHOW as readonly string[]).includes(params.show) ? (params.show as Show) : "open";

  await refreshFollowUps();
  const [rows, access] = await Promise.all([listFollowUps(month === "all" ? null : monthStart(month)), getAccess()]);
  const shown = rows.filter((r) => show === "all" || (show === "done" ? r.outcome !== null : r.outcome === null));
  let line = t("followUp.allMonthsLine");
  if (month !== "all") {
    const [y, m] = month.split("-").map(Number);
    const soldIn = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    line = t("followUp.monthLine", { due: formatMonthLabel(month), sold: formatMonthLabel(soldIn) });
  }

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("followUp.intro")}</p>
      <FollowUpFilter months={months} month={month} shows={SHOW} show={show} />
      <InfoStrip icon={CalendarDays}>{line}</InfoStrip>
      <FollowUpTotals counts={countRows(rows)} />
      <Panel
        title={t("followUp.listTitle")}
        description={t(shown.length === 1 ? "followUp.listCountOne" : "followUp.listCount", { n: formatCount(shown.length) })}
      >
        <FollowUpTable
          rows={shown}
          canUpdate={can(access, "followup.update")}
          showMonth={month === "all"}
          empty={t(rows.length ? "followUp.noneShown" : "followUp.none")}
        />
      </Panel>
    </div>
  );
}

export default function FollowUpPage({ searchParams }: { searchParams: Search }) {
  return (
    <FollowUpShell>
      <DueList searchParams={searchParams} />
    </FollowUpShell>
  );
}
