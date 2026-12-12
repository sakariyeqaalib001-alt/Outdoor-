import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, CheckCircle2, Clock, Hourglass, PackageOpen, Pencil, Search, Send, Ticket, UserCheck, UserPlus } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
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
import { getCampaign, getCampaignAgents, listCampaignVouchers } from "@/server/vouchers/queries";
import { getCampaignBranchCounts, getCampaignBranches, listBranches } from "@/server/vouchers/redeem-queries";
import { PHASE_BADGE, VOUCHER_BADGE } from "../voucher-labels";
import { CancelHandoutDialog, IncreaseDialog, RevokeDialog, TakeBackDialog } from "../vouchers-ui";

export const metadata: Metadata = { title: t("nav.vouchers") };

type Params = Promise<{ id: string }>;
type Search = Promise<{ q?: string }>;

/** One campaign: terms, the eight counters, agents (V2), quantity history and its vouchers (V1, D-58). */
async function Campaign({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ id }, { q }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  const manage = can(access, "vouchers.manage");
  const allocate = can(access, "vouchers.allocate");
  if (!manage && !allocate) return <AccessDenied />;
  const superAdmin = access.roles.includes("super_admin");
  const [{ summary: c, changes }, agents, vouchers, accepted, byBranch, branches] = await Promise.all([
    getCampaign(id), allocate ? getCampaignAgents(id) : Promise.resolve([]), listCampaignVouchers(id, q),
    getCampaignBranches(id), getCampaignBranchCounts(id), listBranches(),
  ]);
  if (!c) notFound();
  const open = c.phase !== "ended";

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
        <div className="flex flex-wrap gap-2">
          {allocate && open && c.unallocated > 0 ? (
            <Button asChild className="h-11 md:h-9"><Link href={`/vouchers/allocate?campaign=${c.campaign_id}`}><UserPlus aria-hidden="true" />{t("vouchers.alloc.button")}</Link></Button>
          ) : null}
          {manage ? <Button asChild variant="outline" className="h-11 md:h-9"><Link href={`/vouchers/${c.campaign_id}/edit`}><Pencil aria-hidden="true" />{t("vouchers.edit")}</Link></Button> : null}
          {manage && superAdmin ? <IncreaseDialog id={c.campaign_id} approved={c.approved} /> : null}
        </div>
      </section>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-3.5 xl:gap-4">
        {tiles.map(([icon, label, n]) => (
          <OverviewKpi key={label} icon={icon} size="md" zero={n === 0} label={t(label)} value={formatCount(n)} />
        ))}
      </div>
      <InfoStrip>{t("vouchers.countersNote")}</InfoStrip>
      <Panel
        title={t("vouchers.byBranch.title")}
        description={t("vouchers.byBranch.accepted", {
          where: accepted.all ? t("vouchers.form.allBranches") : branches.filter((b) => accepted.ids.includes(b.id)).map((b) => b.name).join(", ") || "—",
        })}
      >
        {byBranch.length === 0 ? (
          <Empty text={t("vouchers.byBranch.none")} />
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {byBranch.map((b) => (
              <li key={b.branch} className="flex items-center justify-between gap-3 rounded-[10px] border border-border px-3 py-2.5 text-[13.5px]">
                <span className="font-semibold">{b.branch}</span>
                <span className="tabular-nums">{t(b.redeemed === 1 ? "vouchers.byBranch.countOne" : "vouchers.byBranch.count", { n: formatCount(b.redeemed) })}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {allocate ? (
        <Panel title={t("vouchers.agents.title")} description={t(agents.length ? "vouchers.agents.body" : "vouchers.agents.none")}>
          {agents.length ? (
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("vouchers.alloc.agent")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.agents.holding")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.col.distributed")}</TableHead>
                  <TableHead className="text-right">{t("vouchers.col.redeemed")}</TableHead>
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
