import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, Megaphone, Percent, Plus, Printer, Send, Ticket, UserPlus } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getCampaignDashboards, listCampaigns, redemptionRate } from "@/server/vouchers/queries";
import { PHASE_BADGE } from "./voucher-labels";

export const metadata: Metadata = { title: t("nav.vouchers") };

/** Voucher campaigns (Voucher Management V1–V5, D-58): every campaign with its counters, and totals across them (V5). */
async function Campaigns() {
  const access = await getAccess();
  const manage = can(access, "vouchers.manage");
  const allocate = can(access, "vouchers.allocate");
  if (!manage && !allocate) return <AccessDenied />;
  const [campaigns, dashboards] = await Promise.all([listCampaigns(), getCampaignDashboards()]);
  const sum = (k: "generated" | "distributed" | "redeemed") => campaigns.reduce((s, c) => s + c[k], 0);
  const dashOf = (id: string) => dashboards.find((d) => d.campaign_id === id);
  const printed = dashboards.reduce((s, d) => s + d.printed, 0);
  const handedOut = dashboards.reduce((s, d) => s + d.handed_out, 0);
  const rate = redemptionRate(sum("redeemed"), handedOut);
  const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
  const running = campaigns.filter((c) => c.phase === "running").length;

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("vouchers.intro")}</p>
        <div className="flex flex-wrap gap-2">
          {allocate ? <Button asChild variant={manage ? "outline" : "default"} className="h-11 md:h-9"><Link href="/vouchers/allocate"><UserPlus aria-hidden="true" />{t("vouchers.alloc.button")}</Link></Button> : null}
          {manage ? <Button asChild className="h-11 md:h-9"><Link href="/vouchers/new"><Plus aria-hidden="true" />{t("vouchers.newCampaign")}</Link></Button> : null}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-3.5 xl:grid-cols-6 xl:gap-4">
        <OverviewKpi icon={Megaphone} zero={running === 0} label={t("vouchers.kpi.running")} value={formatCount(running)} note={campaigns.length === 1 ? t("vouchers.kpi.ofTotalOne") : t("vouchers.kpi.ofTotal", { n: formatCount(campaigns.length) })} wrapLabel />
        <OverviewKpi icon={Ticket} zero={sum("generated") === 0} label={t("vouchers.kpi.generated")} value={formatCount(sum("generated"))} wrapLabel />
        <OverviewKpi icon={Printer} zero={printed === 0} label={t("vouchers.kpi.printed")} value={formatCount(printed)} wrapLabel />
        <OverviewKpi icon={Send} zero={handedOut === 0} label={t("vouchers.kpi.handedOut")} value={formatCount(handedOut)} wrapLabel />
        <OverviewKpi icon={CheckCircle2} zero={sum("redeemed") === 0} label={t("vouchers.kpi.redeemed")} value={formatCount(sum("redeemed"))} wrapLabel />
        <OverviewKpi icon={Percent} zero={!rate} label={t("vouchers.kpi.rate")} value={pct(rate)} note={t("vouchers.kpi.rateNote")} wrapLabel />
      </div>
      <Panel title={t("vouchers.campaigns")} description={t(campaigns.length === 1 ? "vouchers.campaignsOne" : "vouchers.campaignsMany", { n: formatCount(campaigns.length) })}>
        {campaigns.length === 0 ? <Empty text={t(manage ? "vouchers.noneManage" : "vouchers.none")} /> : (
          <Table className="min-w-[1120px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("vouchers.col.campaign")}</TableHead>
                <TableHead>{t("vouchers.col.dates")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.approved")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.generated")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.printed")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.allocated")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.distributed")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.redeemed")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.rate")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.remaining")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {campaigns.map((c) => (
                <TableRow key={c.campaign_id}>
                  <TableCell className="whitespace-normal">
                    <Link href={`/vouchers/${c.campaign_id}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{c.name}</Link>
                    <span className="block text-xs text-muted-foreground">{c.voucher_type} · {t(`vouchers.customerTypes.${c.customer_type}`)}</span>
                  </TableCell>
                  <TableCell>
                    <span className="tabular-nums">{formatDateOnly(c.start_date)} – {formatDateOnly(c.expiry_date)}</span>
                    <span className="mt-1 block"><StatusBadge status={PHASE_BADGE[c.phase]} label={t(`vouchers.phases.${c.phase}`)} /></span>
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatCount(c.approved)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(c.generated)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(dashOf(c.campaign_id)?.printed ?? 0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(c.allocated)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(c.distributed)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(c.redeemed)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(redemptionRate(c.redeemed, dashOf(c.campaign_id)?.handed_out ?? 0))}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatCount(c.remaining)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function VouchersPage() {
  return (
    <PageShell title={t("vouchers.title")} fallback={<ListSkeleton pills={0} tiles={6} />}>
      <Campaigns />
    </PageShell>
  );
}
