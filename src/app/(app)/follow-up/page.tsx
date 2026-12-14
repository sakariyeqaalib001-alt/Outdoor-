import type { Metadata } from "next";
import { CalendarDays } from "lucide-react";
import { formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { Panel } from "@/components/panel";
import { businessMonth, formatMonthLabel, isWholeYear, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { monthStart } from "@/lib/sales";
import { can, getAccess } from "@/server/auth/access";
import { listFollowUps, refreshFollowUps } from "@/server/follow-up/queries";
import { getConsents } from "@/server/whatsapp/queries";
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
 * every follow-up month of the chosen year together (D-44; whole year per owner request, 10 Dec 2026).
 */
async function DueList({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const current = businessMonth(new Date());
  const month = pickedMonth(params.month, current, { wholeYear: true });
  const wholeYear = isWholeYear(month);
  const show: Show = typeof params.show === "string" && (SHOW as readonly string[]).includes(params.show) ? (params.show as Show) : "open";

  await refreshFollowUps();
  const [loaded, access] = await Promise.all([listFollowUps(wholeYear ? null : monthStart(month)), getAccess()]);
  const rows = wholeYear ? loaded.filter((r) => r.due_month.startsWith(month)) : loaded;
  const shown = rows.filter((r) => show === "all" || (show === "done" ? r.outcome !== null : r.outcome === null));
  // The WhatsApp answer each customer gave on a follow-up call (W3), for the record pop-up.
  const consents = can(access, "followup.update") ? await getConsents("follow_up", shown.map((r) => r.id)) : undefined;
  let line: string;
  if (wholeYear) {
    line = t("followUp.yearLine", { year: month, from: formatMonthLabel(`${Number(month) - 1}-12`), to: formatMonthLabel(`${month}-11`) });
  } else {
    const [y, m] = month.split("-").map(Number);
    const soldIn = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
    line = t("followUp.monthLine", { due: formatMonthLabel(month), sold: formatMonthLabel(soldIn) });
  }

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("followUp.intro")}</p>
      <FollowUpFilter current={current} month={month} shows={SHOW} show={show} />
      <InfoStrip icon={CalendarDays}>{line}</InfoStrip>
      <FollowUpTotals counts={countRows(rows)} />
      <Panel
        title={t("followUp.listTitle")}
        description={t(shown.length === 1 ? "followUp.listCountOne" : "followUp.listCount", { n: formatCount(shown.length) })}
      >
        <FollowUpTable
          rows={shown}
          canUpdate={can(access, "followup.update")}
          consents={consents}
          showMonth={wholeYear}
          empty={rows.length ? t("followUp.noneShown") : wholeYear ? t("followUp.noneYear", { year: month }) : t("followUp.none")}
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
