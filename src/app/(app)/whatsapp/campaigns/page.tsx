import type { Metadata } from "next";
import Link from "next/link";
import { Clock, Plus } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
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
import { AUDIENCE_GROUPS } from "@/lib/whatsapp-audiences";
import { CAMPAIGN_STATUSES } from "@/lib/whatsapp-campaigns";
import { can, getAccess } from "@/server/auth/access";
import { listCampaigns, myUserId } from "@/server/whatsapp/campaigns";
import { CampaignFilters } from "./campaign-filters";
import { CAMPAIGN_BADGE } from "./campaign-labels";

export const metadata: Metadata = { title: t("whatsapp.campaigns.title") };

type Search = Promise<Record<string, string | string[] | undefined>>;
const pick = <T extends string>(v: unknown, list: readonly T[]) => (typeof v === "string" && (list as readonly string[]).includes(v) ? v : "");

/** WHATSAPP → Campaigns (W4, D-60): every campaign with its group, template, people, time and status; New Campaign. */
async function Content({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, ["whatsapp.campaigns", "whatsapp.campaigns_approve"])) return <AccessDenied />;
  const params = await searchParams;
  const status = pick(params.status, CAMPAIGN_STATUSES);
  const audience = pick(params.audience, AUDIENCE_GROUPS);
  const [all, me] = await Promise.all([listCampaigns(), myUserId()]);
  const rows = all.filter((r) => (!status || r.status === status) && (!audience || r.audience === audience));
  const mine = can(access, "whatsapp.campaigns_approve")
    ? all.filter((r) => r.status === "pending" && r.created_by !== me && r.submitted_by !== me).length : 0;

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("whatsapp.campaigns.intro")}</p>
        {can(access, "whatsapp.campaigns") ? (
          <Button asChild className="h-11 md:h-9"><Link href="/whatsapp/campaigns/new"><Plus aria-hidden="true" />{t("whatsapp.campaigns.new")}</Link></Button>
        ) : null}
      </div>
      {mine > 0 ? (
        <InfoStrip icon={Clock}>
          {t(mine === 1 ? "whatsapp.campaigns.waitingOne" : "whatsapp.campaigns.waiting", { n: formatCount(mine) })}{" "}
          <Link href="/whatsapp/campaigns?status=pending" className="font-semibold text-brand-link underline-offset-4 hover:underline">{t("whatsapp.campaigns.showWaiting")}</Link>
        </InfoStrip>
      ) : null}
      <CampaignFilters status={status} audience={audience} />
      <Panel title={t("whatsapp.campaigns.listTitle")} description={t(rows.length === 1 ? "whatsapp.campaigns.countOne" : "whatsapp.campaigns.count", { n: formatCount(rows.length) })}>
        {rows.length === 0 ? (
          <Empty text={t(status || audience ? "whatsapp.campaigns.noMatch" : "whatsapp.campaigns.none")} />
        ) : (
          <Table className="min-w-[880px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("whatsapp.campaigns.col.campaign")}</TableHead>
                <TableHead>{t("whatsapp.campaigns.col.group")}</TableHead>
                <TableHead>{t("whatsapp.campaigns.col.template")}</TableHead>
                <TableHead className="text-right">{t("whatsapp.campaigns.col.people")}</TableHead>
                <TableHead>{t("whatsapp.campaigns.col.when")}</TableHead>
                <TableHead>{t("whatsapp.campaigns.col.status")}</TableHead>
                <TableHead>{t("whatsapp.campaigns.col.updated")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-normal">
                    <Link href={`/whatsapp/campaigns/${r.id}`} className="font-semibold text-foreground underline-offset-4 hover:text-brand-link hover:underline">{r.name}</Link>
                    <span className="block text-xs text-muted-foreground">{`${r.audience_name}${r.created_by_name ? ` · ${r.created_by_name}` : ""}`}</span>
                  </TableCell>
                  <TableCell>{t(`whatsapp.templates.audiences.${r.audience}`)}</TableCell>
                  <TableCell className="whitespace-normal">{r.template_name}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {r.eligible_count === null ? "—" : ["sending", "paused", "completed"].includes(r.status) || r.sent_count > 0
                      ? t("whatsapp.campaigns.sentOf", { sent: formatCount(r.sent_count), n: formatCount(r.eligible_count) }) : formatCount(r.eligible_count)}
                  </TableCell>
                  <TableCell className="tabular-nums">{r.send_at ? formatBusinessDateTime(new Date(r.send_at)) : t("whatsapp.campaigns.asSoon")}</TableCell>
                  <TableCell><StatusBadge status={CAMPAIGN_BADGE[r.status]} label={t(`whatsapp.campaigns.statuses.${r.status}`)} /></TableCell>
                  <TableCell className="tabular-nums">{formatBusinessDateTime(new Date(r.updated_at))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function CampaignsPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("whatsapp.campaigns.title")} fallback={<ListSkeleton tiles={0} />}>
      <Content searchParams={searchParams} />
    </PageShell>
  );
}
