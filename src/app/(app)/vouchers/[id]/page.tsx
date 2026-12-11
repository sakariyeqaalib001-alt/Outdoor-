import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, Pencil, CheckCircle2, Clock, Hourglass, PackageOpen, Send, Ticket, UserCheck } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getCampaign } from "@/server/vouchers/queries";
import { PHASE_BADGE } from "../voucher-labels";
import { IncreaseDialog } from "../vouchers-ui";

export const metadata: Metadata = { title: t("nav.vouchers") };

type Params = Promise<{ id: string }>;

const STATUS_BADGE = { unallocated: "reversed", allocated: "pending", distributed: "active", redeemed: "approved", revoked: "rejected" } as const;

/** One campaign: terms, the eight counters, quantity history and its vouchers (V1, D-58). */
async function Campaign({ params }: { params: Params }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "vouchers.read")) return <AccessDenied />;
  const manage = can(access, "vouchers.manage");
  const superAdmin = access.roles.includes("super_admin");
  const { summary: c, vouchers, changes } = await getCampaign(id);
  if (!c) notFound();

  const tiles: [typeof Ticket, MessageKey, number][] = [
    [Ticket, "vouchers.col.generated", c.generated],
    [PackageOpen, "vouchers.col.unallocated", c.unallocated],
    [UserCheck, "vouchers.col.allocated", c.allocated],
    [Send, "vouchers.col.distributed", c.distributed],
    [CheckCircle2, "vouchers.col.redeemed", c.redeemed],
    [Hourglass, "vouchers.col.expired", c.expired],
    [Clock, "vouchers.col.active", c.active],
    [Ban, "vouchers.col.remaining", c.remaining],
  ];

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/vouchers" className="flex w-fit items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft aria-hidden="true" className="size-3.5 stroke-2" />{t("vouchers.back")}
      </Link>
      <section className={`${CARD} ${PAD} flex flex-wrap items-start justify-between gap-3`}>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg leading-snug text-foreground normal-case">{c.name}</h2>
            <StatusBadge status={PHASE_BADGE[c.phase]} label={t(`vouchers.phases.${c.phase}`)} />
          </div>
          <p className="text-[13px] text-muted-foreground">
            {t("vouchers.headerLine", {
              offer: c.voucher_type, type: t(`vouchers.customerTypes.${c.customer_type}`),
              from: formatDateOnly(c.start_date), to: formatDateOnly(c.expiry_date), n: formatCount(c.approved),
            })}
          </p>
        </div>
        {manage ? (
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="h-11 md:h-9"><Link href={`/vouchers/${c.campaign_id}/edit`}><Pencil aria-hidden="true" />{t("vouchers.edit")}</Link></Button>
            {superAdmin ? <IncreaseDialog id={c.campaign_id} approved={c.approved} /> : null}
          </div>
        ) : null}
      </section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-3.5 xl:gap-4">
        {tiles.map(([icon, label, n]) => (
          <OverviewKpi key={label} icon={icon} size="md" zero={n === 0} label={t(label)} value={formatCount(n)} />
        ))}
      </div>
      <InfoStrip>{t("vouchers.countersNote")}</InfoStrip>
      {changes.length ? (
        <Panel title={t("vouchers.history")} description={t("vouchers.historyBody")}>
          <Table className="min-w-[560px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("vouchers.col.when")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.from")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.to")}</TableHead>
                <TableHead>{t("vouchers.col.reason")}</TableHead>
                <TableHead>{t("vouchers.col.by")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {changes.map((h) => (
                <TableRow key={h.changed_at}>
                  <TableCell className="tabular-nums">{formatBusinessDateTime(new Date(h.changed_at))}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(h.from_quantity)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{formatCount(h.to_quantity)}</TableCell>
                  <TableCell className="whitespace-normal">{h.reason}</TableCell>
                  <TableCell>{h.changed_by_name ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      ) : null}
      <Panel title={t("vouchers.vouchersTitle")}
        description={t(vouchers.length < c.generated ? "vouchers.vouchersFirst" : "vouchers.vouchersAll", { n: formatCount(vouchers.length), total: formatCount(c.generated) })}>
        {vouchers.length === 0 ? <Empty text={t("vouchers.noVouchers")} /> : (
          <Table className="min-w-[420px]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-16 text-right">#</TableHead>
                <TableHead>{t("vouchers.col.code")}</TableHead>
                <TableHead>{t("vouchers.col.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {vouchers.map((v) => (
                <TableRow key={v.id}>
                  <TableCell className="text-right text-muted-foreground tabular-nums">{v.seq}</TableCell>
                  <TableCell className="font-mono font-semibold text-foreground">{v.code}</TableCell>
                  <TableCell><StatusBadge status={STATUS_BADGE[v.status as keyof typeof STATUS_BADGE] ?? "reversed"} label={t(`vouchers.statuses.${v.status}` as MessageKey)} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function CampaignPage({ params }: { params: Params }) {
  return (
    <PageShell title={t("vouchers.title")} fallback={<DetailSkeleton />}>
      <Campaign params={params} />
    </PageShell>
  );
}
