import type { Metadata } from "next";
import Link from "next/link";
import { Hourglass, Layers, Plus, Printer, Settings2, Truck, TriangleAlert } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getPrintSettings, listPrintBatches, listPrintCampaigns } from "@/server/vouchers/print-queries";
import { BATCH_BADGE } from "../voucher-labels";

export const metadata: Metadata = { title: t("nav.voucherPrint") };

/** Design & Print (V3, D-58, T-56): every print batch, newest first, and the way to a new batch. */
async function PrintBatches() {
  const access = await getAccess();
  if (!can(access, "vouchers.print")) return <AccessDenied />;
  const [batches, campaigns, settings] = await Promise.all([listPrintBatches(), listPrintCampaigns(), getPrintSettings()]);
  const printed = campaigns.reduce((s, c) => s + c.printed, 0);
  const ready = campaigns.filter((c) => !c.ended).reduce((s, c) => s + c.blank_ready, 0);
  const atPrinter = batches.filter((b) => b.status === "sent").length;

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("vouchers.print.intro")}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className="h-11 md:h-9"><Link href="/vouchers/print/settings"><Settings2 aria-hidden="true" />{t("vouchers.print.settingsButton")}</Link></Button>
          <Button asChild className="h-11 md:h-9"><Link href="/vouchers/print/new"><Plus aria-hidden="true" />{t("vouchers.print.newBatch")}</Link></Button>
        </div>
      </div>
      {!settings?.qr_base_url ? (
        <InfoStrip icon={TriangleAlert} tone="warning">
          {t("vouchers.print.noAddress")}{" "}
          <Link href="/vouchers/print/settings" className="font-semibold text-brand-link underline-offset-4 hover:underline">{t("vouchers.print.setAddress")}</Link>
        </InfoStrip>
      ) : null}
      <div className="grid grid-cols-2 gap-3 md:gap-3.5 xl:grid-cols-4 xl:gap-4">
        <OverviewKpi icon={Layers} zero={batches.length === 0} label={t("vouchers.print.kpi.batches")} value={formatCount(batches.length)} wrapLabel />
        <OverviewKpi icon={Printer} zero={printed === 0} label={t("vouchers.print.kpi.printed")} value={formatCount(printed)}
          note={campaigns.length === 1 ? t("vouchers.print.kpiNoteOne") : t("vouchers.print.kpiNote", { n: formatCount(campaigns.length) })} wrapLabel />
        <OverviewKpi icon={Truck} zero={atPrinter === 0} label={t("vouchers.print.kpi.atPrinter")} value={formatCount(atPrinter)} wrapLabel />
        <OverviewKpi icon={Hourglass} zero={ready === 0} label={t("vouchers.print.kpi.ready")} value={formatCount(ready)} wrapLabel />
      </div>
      <Panel title={t("vouchers.print.batchesTitle")} description={t("vouchers.print.batchesBody")}>
        {batches.length === 0 ? <Empty text={t("vouchers.print.noBatches")} /> : (
          <Table className="min-w-[940px]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-20">{t("vouchers.print.col.batch")}</TableHead>
                <TableHead>{t("vouchers.print.col.campaign")}</TableHead>
                <TableHead className="text-right">{t("vouchers.print.col.cards")}</TableHead>
                <TableHead>{t("vouchers.print.col.type")}</TableHead>
                <TableHead>{t("vouchers.print.col.design")}</TableHead>
                <TableHead>{t("vouchers.print.col.status")}</TableHead>
                <TableHead>{t("vouchers.print.col.made")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((b) => (
                <TableRow key={b.batch_id}>
                  <TableCell>
                    <Link href={`/vouchers/print/${b.batch_id}`} className="font-semibold text-brand-link tabular-nums underline-offset-4 hover:underline">#{b.batch_no}</Link>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="font-semibold">{b.campaign_name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {b.kind === "reprint" ? t("vouchers.print.kinds.reprint", { n: b.reprint_of_no ?? "—" }) : t("vouchers.print.kinds.original")}
                      {b.reprints ? ` · ${t("vouchers.print.batch.reprintsTitle")} ${formatCount(b.reprints)}` : ""}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span className="font-semibold">{formatCount(b.card_count)}</span>
                    {b.first_seq ? <span className="block text-xs text-muted-foreground">{b.first_seq === b.last_seq ? `#${b.first_seq}` : `#${b.first_seq}–${b.last_seq}`}</span> : null}
                  </TableCell>
                  <TableCell>{t(b.personalised ? "vouchers.print.types.personalised" : "vouchers.print.types.blank")}</TableCell>
                  <TableCell className="whitespace-normal">
                    {t(`vouchers.print.templates.${b.design.template}`)}
                    <span className="block text-xs text-muted-foreground">{t(`vouchers.print.sizes.${b.layout.size}`)}</span>
                  </TableCell>
                  <TableCell><StatusBadge status={BATCH_BADGE[b.status]} label={t(`vouchers.print.statuses.${b.status}`)} /></TableCell>
                  <TableCell className="whitespace-normal">
                    <span className="tabular-nums">{formatBusinessDateTime(new Date(b.created_at))}</span>
                    <span className="block text-xs text-muted-foreground">{b.created_by_name ?? "—"}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function PrintPage() {
  return (
    <PageShell title={t("vouchers.print.title")} fallback={<ListSkeleton />}>
      <PrintBatches />
    </PageShell>
  );
}
