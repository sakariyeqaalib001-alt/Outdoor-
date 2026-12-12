import type { Metadata } from "next";
import Link from "next/link";
import { Ban, CheckCircle2, Plus, Send, Ticket } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Notice } from "@/components/notice";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { maskPhone } from "@/lib/phone";
import { can, getAccess } from "@/server/auth/access";
import { getMyVouchers } from "@/server/vouchers/queries";
import { PHASE_BADGE, VOUCHER_BADGE } from "../voucher-labels";

export const metadata: Metadata = { title: t("nav.myVouchers") };

/** The signed-in agent's cards: what they hold, what they handed out, what was redeemed (V2, D-58). */
async function Mine() {
  const access = await getAccess();
  if (!can(access, "vouchers.distribute")) return <AccessDenied />;
  if (access.roles.includes("super_admin")) return <Notice icon={Ban} body={t("vouchers.mine.superAdmin")} className="mx-auto w-full max-w-2xl" />;
  const { campaigns, vouchers } = await getMyVouchers();
  const sum = (k: "holding" | "distributed" | "redeemed") => campaigns.reduce((s, c) => s + c[k], 0);
  const canGive = campaigns.some((c) => c.phase !== "ended" && c.holding > 0);

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("vouchers.mine.intro")}</p>
        {canGive ? (
          <Button asChild className="h-11 md:h-9"><Link href="/vouchers/give"><Plus aria-hidden="true" />{t("vouchers.give.title")}</Link></Button>
        ) : null}
      </div>
      <div className="grid grid-cols-3 gap-3 md:gap-3.5 xl:gap-4">
        <OverviewKpi icon={Ticket} zero={sum("holding") === 0} label={t("vouchers.mine.holding")} value={formatCount(sum("holding"))} wrapLabel />
        <OverviewKpi icon={Send} zero={sum("distributed") === 0} label={t("vouchers.mine.given")} value={formatCount(sum("distributed"))} wrapLabel />
        <OverviewKpi icon={CheckCircle2} zero={sum("redeemed") === 0} label={t("vouchers.mine.redeemed")} value={formatCount(sum("redeemed"))} wrapLabel />
      </div>
      {campaigns.length === 0 ? (
        <Panel title={t("vouchers.mine.cards")}><Empty text={t("vouchers.mine.none")} /></Panel>
      ) : campaigns.map((c) => {
        const rows = vouchers.filter((v) => v.campaign_id === c.campaign_id);
        return (
          <Panel
            key={c.campaign_id}
            title={c.name}
            description={t("vouchers.mine.campaignLine", {
              offer: c.voucher_type, type: t(`vouchers.customerTypes.${c.customer_type}`), to: formatDateOnly(c.expiry_date),
            })}
            action={<StatusBadge status={PHASE_BADGE[c.phase]} label={t(`vouchers.phases.${c.phase}`)} />}
          >
            {c.holding > 0 ? (
              <p className="mb-3 text-[13px] text-muted-foreground">
                {t(c.first_held === c.last_held ? "vouchers.mine.holdingOne" : "vouchers.mine.holdingRange", {
                  n: formatCount(c.holding), from: c.first_held ?? 0, to: c.last_held ?? 0,
                })}
              </p>
            ) : null}
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16 text-right">#</TableHead>
                  <TableHead>{t("vouchers.col.code")}</TableHead>
                  <TableHead>{t("vouchers.col.status")}</TableHead>
                  <TableHead>{t("vouchers.col.customer")}</TableHead>
                  <TableHead>{t("vouchers.give.city")}</TableHead>
                  <TableHead>{t("vouchers.col.givenOn")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell className="text-right text-muted-foreground tabular-nums">{v.seq}</TableCell>
                    <TableCell className="font-mono font-semibold text-foreground">{v.code}</TableCell>
                    <TableCell><StatusBadge status={VOUCHER_BADGE[v.status as keyof typeof VOUCHER_BADGE] ?? "reversed"} label={t(`vouchers.statuses.${v.status}` as MessageKey)} /></TableCell>
                    <TableCell className="whitespace-normal">
                      {v.customer_name ? (
                        <>
                          <span className="font-semibold">{v.customer_name}</span>
                          {v.customer_phone ? <span className="block text-xs text-muted-foreground tabular-nums">{maskPhone(v.customer_phone)}</span> : null}
                        </>
                      ) : "—"}
                    </TableCell>
                    <TableCell>{v.city ?? "—"}</TableCell>
                    <TableCell className="tabular-nums">{v.distributed_at ? formatBusinessDateTime(new Date(v.distributed_at)) : "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Panel>
        );
      })}
    </div>
  );
}

export default function MyVouchersPage() {
  return (
    <PageShell title={t("vouchers.mine.title")} fallback={<ListSkeleton pills={0} tiles={3} />}>
      <Mine />
    </PageShell>
  );
}
