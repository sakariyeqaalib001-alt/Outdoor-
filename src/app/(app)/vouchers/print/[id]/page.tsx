import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Copy, Download } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { cardRanges, sheetGrid, sheetsFor } from "@/lib/voucher-print";
import { can, getAccess } from "@/server/auth/access";
import { getPrintBatch } from "@/server/vouchers/print-queries";
import { BATCH_BADGE, VOUCHER_BADGE } from "../../voucher-labels";
import { CancelBatchDialog, MarkPrintedDialog, MarkSentDialog } from "./batch-actions";

export const metadata: Metadata = { title: t("nav.voucherPrint") };

type Params = Promise<{ id: string }>;

const when = (at: string | null, name: string | null) => (at ? t("vouchers.print.batch.byLine", { when: formatBusinessDateTime(new Date(at)), name: name ?? "—" }) : null);

/** One print batch (V3, T-56): its frozen design and layout, status steps, PDF, cards and reprints. */
async function Batch({ params }: { params: Params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "vouchers.print")) return <AccessDenied />;
  const { batch: b, cards, reprints } = await getPrintBatch(id);
  if (!b) notFound();
  const grid = sheetGrid(b.layout);
  const open = b.status === "generated" || b.status === "sent";
  const common = { id: b.batch_id, cards: b.card_count, campaign: b.campaign_name, batchNo: b.batch_no };
  const cardsLabel = b.card_count === 1 ? t("vouchers.print.batch.cardsOne") : t("vouchers.print.batch.cardsMany", { n: formatCount(b.card_count) });

  const rows: [MessageKey, React.ReactNode][] = [
    ["vouchers.print.batch.campaign", <Link key="c" href={`/vouchers/${b.campaign_id}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{b.campaign_name}</Link>],
    ["vouchers.print.batch.kind", b.kind === "reprint"
      ? <Link key="k" href={`/vouchers/print/${b.reprint_of}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{t("vouchers.print.kinds.reprint", { n: b.reprint_of_no ?? "—" })}</Link>
      : t("vouchers.print.kinds.original")],
    ["vouchers.print.batch.type", t(b.personalised ? "vouchers.print.types.personalised" : "vouchers.print.types.blank")],
    ["vouchers.print.batch.design", `${t(`vouchers.print.templates.${b.design.template}`)} · ${t(`vouchers.print.colors.${b.design.color}`)} · ${t(b.design.back ? "vouchers.print.batch.backOn" : "vouchers.print.batch.backOff")}`],
    ["vouchers.print.batch.fields", b.design.fields.length ? b.design.fields.map((f) => t(`vouchers.print.card.fields.${f}`)).join(", ") : t("vouchers.print.batch.noFields")],
    ["vouchers.print.batch.size", t(`vouchers.print.sizeNames.${b.layout.size}`)],
    ["vouchers.print.batch.layout", `${t("vouchers.print.batch.layoutValue", { bleed: b.layout.bleed_mm, safe: b.layout.safe_mm, gap: b.layout.gap_mm })} · ${t(b.layout.crop_marks ? "vouchers.print.batch.cropMarksOn" : "vouchers.print.batch.cropMarksOff")}`],
    ["vouchers.print.form.perSheet", sheetsFor(b.card_count, grid.perSheet) === 1
      ? t("vouchers.print.batch.perSheetOne", { n: grid.perSheet })
      : t("vouchers.print.batch.perSheet", { n: grid.perSheet, sheets: formatCount(sheetsFor(b.card_count, grid.perSheet)) })],
    ["vouchers.print.batch.qr", b.content.qr_base_url ?? "—"],
    ["vouchers.print.batch.made", when(b.created_at, b.created_by_name)],
  ];
  if (b.sent_at) rows.push(["vouchers.print.batch.sent", when(b.sent_at, b.sent_by_name)]);
  if (b.printed_at) rows.push(["vouchers.print.batch.printed", `${t("vouchers.print.batch.printedValue", { n: formatCount(b.printed_quantity ?? 0) })} · ${when(b.printed_at, b.printed_by_name)}`]);
  if (b.cancelled_at) rows.push(["vouchers.print.batch.cancelled", when(b.cancelled_at, b.cancelled_by_name)], ["vouchers.print.batch.reason", b.cancel_reason]);
  if (b.reprint_reason) rows.push(["vouchers.print.batch.reprintReason", b.reprint_reason]);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/vouchers/print" className="flex w-fit items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-3.5 stroke-2" />{t("vouchers.print.batch.back")}
      </Link>
      <section className={`${CARD} ${PAD} flex flex-wrap items-start justify-between gap-3`}>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg leading-snug text-foreground normal-case">{t("vouchers.print.batch.title", { n: b.batch_no })}</h2>
            <StatusBadge status={BATCH_BADGE[b.status]} label={t(`vouchers.print.statuses.${b.status}`)} />
          </div>
          <p className="text-[13px] text-muted-foreground">
            {t("vouchers.print.batch.headerLine", {
              campaign: b.campaign_name, cards: cardsLabel,
              type: t(b.personalised ? "vouchers.print.types.personalised" : "vouchers.print.types.blank"), size: t(`vouchers.print.sizes.${b.layout.size}`),
            })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {b.status !== "cancelled" ? (
            <Button asChild className="h-11 md:h-9"><a href={`/api/vouchers/print/${b.batch_id}/pdf`} download><Download aria-hidden="true" />{t("vouchers.print.batch.download")}</a></Button>
          ) : null}
          {b.status === "generated" ? <MarkSentDialog {...common} /> : null}
          {open ? <MarkPrintedDialog {...common} /> : null}
          {b.status !== "cancelled" ? (
            <Button asChild variant="outline" className="h-11 md:h-9"><Link href={`/vouchers/print/${b.batch_id}/reprint`}><Copy aria-hidden="true" />{t("vouchers.print.batch.reprint")}</Link></Button>
          ) : null}
          {open ? <CancelBatchDialog {...common} /> : null}
        </div>
      </section>

      <Panel title={t("vouchers.print.batch.details")}>
        <dl className="grid gap-x-6 gap-y-2.5 text-[13.5px] md:grid-cols-[180px_minmax(0,1fr)]">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{t(label)}</dt>
              <dd className="font-semibold break-words text-foreground">{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      {b.kind === "original" ? (
        <Panel title={t("vouchers.print.batch.reprintsTitle")} description={t(reprints.length ? "vouchers.print.batch.reprintsBody" : "vouchers.print.batch.noReprints")}>
          {reprints.length ? (
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">{t("vouchers.print.col.batch")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.print.col.cards")}</TableHead>
                  <TableHead>{t("vouchers.print.col.status")}</TableHead>
                  <TableHead>{t("vouchers.print.col.made")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reprints.map((r) => (
                  <TableRow key={r.batch_id}>
                    <TableCell><Link href={`/vouchers/print/${r.batch_id}`} className="font-semibold text-brand-link tabular-nums underline-offset-4 hover:underline">#{r.batch_no}</Link></TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(r.card_count)}</TableCell>
                    <TableCell><StatusBadge status={BATCH_BADGE[r.status]} label={t(`vouchers.print.statuses.${r.status}`)} /></TableCell>
                    <TableCell className="whitespace-normal">
                      <span className="tabular-nums">{formatBusinessDateTime(new Date(r.created_at))}</span>
                      <span className="block text-xs text-muted-foreground">{r.created_by_name ?? "—"}</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}
        </Panel>
      ) : null}

      <Panel title={t("vouchers.print.batch.cardsTitle")} description={cardRanges(cards.map((c) => c.seq))}>
        {cards.length === 0 ? <Empty text={t("vouchers.noVouchers")} /> : (
          <div className="max-h-[560px] overflow-auto">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16 text-right">#</TableHead>
                  <TableHead>{t("vouchers.col.code")}</TableHead>
                  <TableHead>{t("vouchers.col.status")}</TableHead>
                  {b.personalised ? <TableHead>{t("vouchers.col.customer")}</TableHead> : null}
                  <TableHead className="text-right">{t("vouchers.print.batch.timesReprinted")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cards.map((c) => (
                  <TableRow key={c.voucher_id}>
                    <TableCell className="text-right text-muted-foreground tabular-nums">{c.seq}</TableCell>
                    <TableCell className="font-mono font-semibold text-foreground">{c.code}</TableCell>
                    <TableCell>
                      <StatusBadge status={VOUCHER_BADGE[c.status as keyof typeof VOUCHER_BADGE] ?? "reversed"} label={t(`vouchers.statuses.${c.status}` as MessageKey)} />
                    </TableCell>
                    {b.personalised ? (
                      <TableCell className="whitespace-normal">
                        <span className="font-semibold">{c.customer_name ?? "—"}</span>
                        {c.phone_masked ? <span className="block text-xs text-muted-foreground tabular-nums">{c.phone_masked}</span> : null}
                      </TableCell>
                    ) : null}
                    <TableCell className="text-right tabular-nums">{c.times_reprinted ? formatCount(c.times_reprinted) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}

export default function PrintBatchPage({ params }: { params: Params }) {
  return (
    <PageShell title={t("vouchers.print.title")} fallback={<DetailSkeleton />}>
      <Batch params={params} />
    </PageShell>
  );
}
