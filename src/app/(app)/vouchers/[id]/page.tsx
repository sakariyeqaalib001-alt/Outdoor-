import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, CheckCircle2, Clock, Download, Hourglass, PackageOpen, Pencil, Percent, Printer, Search, Send, ShieldX, Stamp, Ticket, UserCheck, UserPlus } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { FigureList, OverviewKpi } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { maskPhone } from "@/lib/phone";
import { getCatalogue } from "@/server/reports/data";
import {
  getCampaign, getCampaignAgentSales, getCampaignAgents, getCampaignBatches, getCampaignCities, getCampaignDashboards, listCampaignVouchers, redemptionRate,
} from "@/server/vouchers/queries";
import { getCampaignBranchCounts, getCampaignBranches, listBranches } from "@/server/vouchers/redeem-queries";
import { BATCH_BADGE, PHASE_BADGE, VOUCHER_BADGE } from "../voucher-labels";
import { CancelHandoutDialog, IncreaseDialog, RevokeDialog, TakeBackDialog } from "../vouchers-ui";

export const metadata: Metadata = { title: t("nav.vouchers") };

type Params = Promise<{ id: string }>;
type Search = Promise<{ q?: string }>;

/**
 * One campaign: terms, the counters (V1) and the V5 dashboard — printed, handed out, redemption rate, sales from
 * redeemed vouchers, by branch / city / print batch / agent — the per-card download, quantity history and its vouchers.
 * Issued, printed, handed out and redeemed are separate counts (spec §10, D-58).
 */
async function Campaign({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ id }, { q }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  const manage = can(access, "vouchers.manage");
  const allocate = can(access, "vouchers.allocate");
  if (!manage && !allocate) return <AccessDenied />;
  const superAdmin = access.roles.includes("super_admin");
  const [{ summary: c, changes }, agents, vouchers, accepted, byBranch, branches, [dash], byCity, batches, agentSales, catalogue] = await Promise.all([
    getCampaign(id), allocate ? getCampaignAgents(id) : Promise.resolve([]), listCampaignVouchers(id, q),
    getCampaignBranches(id), getCampaignBranchCounts(id), listBranches(), getCampaignDashboards(id), getCampaignCities(id),
    getCampaignBatches(id), allocate ? getCampaignAgentSales(id) : Promise.resolve([]), getCatalogue().catch(() => []),
  ]);
  if (!c || !dash) notFound();
  const open = c.phase !== "ended";
  const rate = redemptionRate(c.redeemed, dash.handed_out);
  const canDownload = catalogue.some((r) => r.report === "vouchers" && r.can_export);
  const salesOf = (agent: string) => agentSales.find((s) => s.agent_id === agent);
  const saleStats: [MessageKey, number][] = [
    ["vouchers.dash.salesPending", dash.sales_pending],
    ["vouchers.dash.salesApproved", dash.sales_approved],
    ["vouchers.dash.salesOpen", dash.sales_open],
    ["vouchers.dash.salesMissed", dash.sales_missed],
  ];

  const tiles: [typeof Ticket, MessageKey, string, boolean][] = [
    [Stamp, "vouchers.col.approved", formatCount(c.approved), c.approved === 0],
    [Ticket, "vouchers.col.generated", formatCount(c.generated), c.generated === 0],
    [Printer, "vouchers.col.printed", formatCount(dash.printed), dash.printed === 0],
    [PackageOpen, "vouchers.col.unallocated", formatCount(c.unallocated), c.unallocated === 0],
    [UserCheck, "vouchers.col.allocated", formatCount(c.allocated), c.allocated === 0],
    [Send, "vouchers.col.distributed", formatCount(c.distributed), c.distributed === 0],
    [CheckCircle2, "vouchers.col.redeemed", formatCount(c.redeemed), c.redeemed === 0],
    [Percent, "vouchers.col.rate", rate === null ? "—" : `${rate}%`, !rate],
    [Clock, "vouchers.col.active", formatCount(c.active), c.active === 0],
    [Hourglass, "vouchers.col.expired", formatCount(c.expired), c.expired === 0],
    [ShieldX, "vouchers.col.revoked", formatCount(c.revoked), c.revoked === 0],
    [Ban, "vouchers.col.remaining", formatCount(c.remaining), c.remaining === 0],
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
        <div className="flex flex-wrap gap-2">
          {allocate && open && c.unallocated > 0 ? (
            <Button asChild className="h-11 md:h-9"><Link href={`/vouchers/allocate?campaign=${c.campaign_id}`}><UserPlus aria-hidden="true" />{t("vouchers.alloc.button")}</Link></Button>
          ) : null}
          {manage ? <Button asChild variant="outline" className="h-11 md:h-9"><Link href={`/vouchers/${c.campaign_id}/edit`}><Pencil aria-hidden="true" />{t("vouchers.edit")}</Link></Button> : null}
          {manage && superAdmin ? <IncreaseDialog id={c.campaign_id} approved={c.approved} /> : null}
          {canDownload
            ? (["xlsx", "csv", "pdf"] as const).map((f) => (
                <Button key={f} asChild variant="outline" className="h-11 md:h-9">
                  <a href={`/api/reports/vouchers?format=${f}&campaign=${c.campaign_id}`} download>
                    <Download aria-hidden="true" />{t(f === "csv" ? "reports.exportCsv" : f === "pdf" ? "reports.exportPdf" : "reports.exportXlsx")}
                  </a>
                </Button>
              ))
            : null}
        </div>
      </section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-3.5 xl:gap-4">
        {tiles.map(([icon, label, value, zero]) => (
          <OverviewKpi key={label} icon={icon} size="md" zero={zero} label={t(label)} value={value} />
        ))}
      </div>
      <InfoStrip>{t("vouchers.countersNote")}</InfoStrip>
      <Panel title={t("vouchers.dash.salesTitle")} description={t("vouchers.dash.salesBody")}>
        <FigureList items={saleStats.map(([label, n]) => [t(label), formatCount(n)])} className="grid-cols-2 sm:grid-cols-4" />
      </Panel>
      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
      <Panel
        title={t("vouchers.byBranch.title")}
        description={t("vouchers.byBranch.accepted", {
          where: accepted.all ? t("vouchers.form.allBranches") : branches.filter((b) => accepted.ids.includes(b.id)).map((b) => b.name).join(", ") || "—",
        })}
      >
        {byBranch.length === 0 ? (
          <Empty text={t("vouchers.byBranch.none")} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("vouchers.verify.branch")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.redeemed")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byBranch.map((b) => (
                <TableRow key={b.branch}>
                  <TableCell className="font-semibold">{b.branch}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(b.redeemed)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
      <Panel title={t("vouchers.dash.cityTitle")} description={t("vouchers.dash.cityBody")}>
        {byCity.length === 0 ? (
          <Empty text={t("vouchers.dash.cityNone")} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("vouchers.board.city")}</TableHead>
                <TableHead className="text-right">{t("vouchers.dash.handedOut")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.redeemed")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.rate")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byCity.map((r) => {
                const cityRate = redemptionRate(r.redeemed, r.handed_out);
                return (
                  <TableRow key={r.city}>
                    <TableCell className="font-semibold">{r.city}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(r.handed_out)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(r.redeemed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{cityRate === null ? "—" : `${cityRate}%`}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>
      </div>
      <Panel title={t("vouchers.dash.batchTitle")} description={t("vouchers.dash.batchBody")}>
        {batches.length === 0 ? (
          <Empty text={t("vouchers.print.noBatches")} />
        ) : (
          <Table className="min-w-[620px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("vouchers.print.col.batch")}</TableHead>
                <TableHead>{t("vouchers.print.col.status")}</TableHead>
                <TableHead className="text-right">{t("vouchers.print.col.cards")}</TableHead>
                <TableHead className="text-right">{t("vouchers.dash.printedQty")}</TableHead>
                <TableHead className="text-right">{t("vouchers.dash.handedOut")}</TableHead>
                <TableHead className="text-right">{t("vouchers.col.redeemed")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((b) => (
                <TableRow key={b.batch_no}>
                  <TableCell className="whitespace-normal">
                    <span className="font-semibold tabular-nums">#{b.batch_no}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t(b.kind === "reprint" ? "vouchers.dash.reprint" : "vouchers.print.kinds.original")} · {formatDateOnly(b.created_at.slice(0, 10))}
                    </span>
                  </TableCell>
                  <TableCell><StatusBadge status={BATCH_BADGE[b.status]} label={t(`vouchers.print.statuses.${b.status}`)} /></TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(b.card_count)}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.printed_quantity === null ? "—" : formatCount(b.printed_quantity)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(b.handed_out)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCount(b.redeemed)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
      {allocate ? (
        <Panel title={t("vouchers.agents.title")} description={t(agents.length ? "vouchers.agents.body" : "vouchers.agents.none")}>
          {agents.length ? (
            <Table className="min-w-[880px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("vouchers.alloc.agent")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.agents.holding")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.col.distributed")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.col.redeemed")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.col.rate")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.dash.sales")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.statuses.revoked")}</TableHead>
                  <TableHead className="w-28"><span className="sr-only">{t("vouchers.agents.actions")}</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {agents.map((a) => (
                  <TableRow key={a.agent_id}>
                    <TableCell className="whitespace-normal">
                      <span className="font-semibold">{a.full_name}</span>
                      {a.team_name ? <span className="block text-xs text-muted-foreground">{a.team_name}</span> : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      <span className="font-semibold">{formatCount(a.holding)}</span>
                      {a.holding ? <span className="block text-xs text-muted-foreground">{a.first_held === a.last_held ? `#${a.first_held}` : `#${a.first_held}–${a.last_held}`}</span> : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(a.distributed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(a.redeemed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{(() => { const r = redemptionRate(a.redeemed, a.distributed + a.redeemed); return r === null ? "—" : `${r}%`; })()}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCount(salesOf(a.agent_id)?.sales ?? 0)}
                      {salesOf(a.agent_id)?.sales_approved ? (
                        <span className="block text-xs text-muted-foreground">{t("vouchers.dash.approvedN", { n: formatCount(salesOf(a.agent_id)!.sales_approved) })}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(a.revoked)}</TableCell>
                    <TableCell className="text-right">
                      {a.holding ? <TakeBackDialog campaign={c.campaign_id} agent={a.agent_id} name={a.full_name} holding={a.holding} /> : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}
        </Panel>
      ) : null}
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
      <Panel
        title={t("vouchers.vouchersTitle")}
        description={t(q ? (vouchers.length === 1 ? "vouchers.vouchersFoundOne" : "vouchers.vouchersFound") : vouchers.length < c.generated && manage ? "vouchers.vouchersFirst" : "vouchers.vouchersAll", {
          n: formatCount(vouchers.length), total: formatCount(c.generated),
        })}
        action={
          <form className="relative w-full sm:w-64" role="search">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input name="q" defaultValue={q ?? ""} placeholder={t("vouchers.searchCode")} aria-label={t("vouchers.searchCode")} className="h-11 pl-9 md:h-9" />
          </form>
        }
      >
        {vouchers.length === 0 ? <Empty text={t(q ? "vouchers.noMatch" : "vouchers.noVouchers")} /> : (
          <Table className="min-w-[860px]">
            <TableHeader>
              <TableRow>
                <TableHead className="w-16 text-right">#</TableHead>
                <TableHead>{t("vouchers.col.code")}</TableHead>
                <TableHead>{t("vouchers.col.status")}</TableHead>
                <TableHead>{t("vouchers.alloc.agent")}</TableHead>
                <TableHead>{t("vouchers.col.customer")}</TableHead>
                <TableHead className="w-48"><span className="sr-only">{t("vouchers.agents.actions")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {vouchers.map((v) => {
                const status = t(`vouchers.statuses.${v.status}` as MessageKey);
                return (
                  <TableRow key={v.id}>
                    <TableCell className="text-right text-muted-foreground tabular-nums">{v.seq}</TableCell>
                    <TableCell className="font-mono font-semibold text-foreground">{v.code}</TableCell>
                    <TableCell><StatusBadge status={VOUCHER_BADGE[v.status as keyof typeof VOUCHER_BADGE] ?? "reversed"} label={status} /></TableCell>
                    <TableCell className="whitespace-normal">{v.agent_name ?? "—"}</TableCell>
                    <TableCell className="whitespace-normal">
                      {v.customer_name ? (
                        <>
                          <span className="font-semibold">{v.customer_name}</span>
                          {v.customer_phone ? <span className="block text-xs text-muted-foreground tabular-nums">{maskPhone(v.customer_phone)}</span> : null}
                        </>
                      ) : "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1.5">
                        {allocate && v.status === "distributed" ? <CancelHandoutDialog id={v.id} code={v.code} customer={v.customer_name ?? "—"} /> : null}
                        {superAdmin && ["unallocated", "allocated", "distributed"].includes(v.status) ? <RevokeDialog id={v.id} code={v.code} status={status} /> : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function CampaignPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <PageShell title={t("vouchers.title")} fallback={<DetailSkeleton />}>
      <Campaign params={params} searchParams={searchParams} />
    </PageShell>
  );
}
