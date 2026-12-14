import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, CircleCheck, CircleX, Clock, PencilLine } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { FormMessage } from "@/components/auth/form-message";
import { FigureList } from "@/components/dashboard/overview";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { WhatsAppPreview } from "@/components/whatsapp-preview";
import { formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { displayPhone } from "@/lib/leads";
import { WHATSAPP_ERRORS } from "@/lib/whatsapp";
import { cn } from "@/lib/utils";
import { CAMPAIGN_EXCLUSIONS, DAILY_LIMIT, daysToSend, type CampaignSummary } from "@/lib/whatsapp-campaigns";
import { can, getAccess } from "@/server/auth/access";
import { countCampaign, getCampaign, listRecipients, myUserId, type CampaignEvent } from "@/server/whatsapp/campaigns";
import { CAMPAIGN_BADGE } from "../campaign-labels";
import { TEMPLATE_BADGE } from "../../templates/template-labels";
import { CampaignActions } from "./campaign-actions";

export const metadata: Metadata = { title: t("whatsapp.campaigns.title") };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

const when = (v: string | null) => (v ? formatBusinessDateTime(new Date(v)) : "—");

function historyLine(e: CampaignEvent): string {
  if (e.action === "rejected" || e.action === "cancelled") return `${t(`whatsapp.campaigns.history.${e.action}`)}: ${String(e.details.reason ?? "")}`;
  if ((e.action === "submitted" || e.action === "approved") && typeof e.details.eligible === "number") {
    if (e.details.eligible === 1) return t(`whatsapp.campaigns.history.${e.action}CountOne`);
    return t(`whatsapp.campaigns.history.${e.action}Count`, { n: formatCount(e.details.eligible) });
  }
  if (e.action === "created" && e.details.copied_from) return t("whatsapp.campaigns.history.copied");
  return t(`whatsapp.campaigns.history.${e.action}` as MessageKey);
}

/** One campaign (W4, D-60): its state, buttons, the message, the counts, the fixed list once approved, and its history. */
async function Detail({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, ["whatsapp.campaigns", "whatsapp.campaigns_approve"])) return <AccessDenied />;
  const [found, me] = await Promise.all([getCampaign(id), myUserId()]);
  if (!found) notFound();
  const { campaign: c, template: tp, events } = found;
  const fixed = c.status === "approved" || (c.status === "cancelled" && c.eligible_count !== null);
  const leftOutTab = query.list === "left";
  const [live, people] = await Promise.all([
    fixed || c.status === "cancelled" ? Promise.resolve<CampaignSummary | null>(null) : countCampaign(id).catch(() => null),
    fixed ? listRecipients(id, leftOutTab) : Promise.resolve(null),
  ]);
  const eligible = fixed ? c.eligible_count ?? 0 : live?.eligible ?? 0;
  const excluded = fixed ? c.excluded : live?.excluded ?? null;
  const firstVars = live?.sample[0]?.vars ?? (!leftOutTab ? people?.rows[0]?.vars : undefined);
  const showCounts = fixed || c.status !== "cancelled";
  const self = me !== null && (me === c.created_by || me === c.submitted_by);
  const group = t(`whatsapp.templates.audiences.${c.audience}`);
  const sendText = c.send_at ? when(c.send_at) : t("whatsapp.campaigns.asSoon");
  // Only a known error code from the form is shown (never free text from the address).
  const problemKey = typeof query.problem === "string" ? WHATSAPP_ERRORS[query.problem] : undefined;
  const problem = query.problem !== undefined && query.saved ? t(problemKey ?? "users.errors.genericError") : "";

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/whatsapp/campaigns" className="inline-flex w-fit items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />{t("whatsapp.campaigns.back")}
      </Link>
      {query.submitted ? <FormMessage notice={t("whatsapp.campaigns.done.submitted")} /> : null}
      {query.saved && !problem ? <FormMessage notice={t("whatsapp.campaigns.done.saved")} /> : null}
      {problem ? <FormMessage error={t("whatsapp.campaigns.page.savedNotSubmitted", { problem })} /> : null}

      <section className={cn(CARD, PAD, "flex flex-col gap-4 shadow-[0_1px_2px_rgb(41_48_51/0.04)]")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-xl leading-tight break-words text-foreground normal-case">{c.name}</h2>
            <p className="text-[13px] text-muted-foreground">{[group, c.audience_name, tp.name].join(" · ")}</p>
          </div>
          <StatusBadge status={CAMPAIGN_BADGE[c.status]} label={t(`whatsapp.campaigns.statuses.${c.status}`)} />
        </div>
        <CampaignActions id={c.id} status={c.status} canEdit={can(access, "whatsapp.campaigns")}
          canDecide={can(access, "whatsapp.campaigns_approve") && !self}
          summary={{ name: c.name, audience: `${c.audience_name} · ${group}`, template: tp.name, people: formatCount(eligible), when: sendText }} />
      </section>

      {c.status === "rejected" ? (
        <InfoStrip icon={CircleX} tone="warning">{t("whatsapp.campaigns.page.rejectedStrip", { reason: c.reject_reason ?? "—", who: c.decided_by_name ?? "—" })}</InfoStrip>
      ) : c.status === "pending" ? (
        <InfoStrip icon={Clock}>{t(self ? "whatsapp.campaigns.page.pendingOwn" : "whatsapp.campaigns.page.pendingStrip")}</InfoStrip>
      ) : c.status === "approved" ? (
        <InfoStrip icon={CircleCheck}>{t("whatsapp.campaigns.page.approvedStrip", { who: c.decided_by_name ?? "—", when: sendText })}</InfoStrip>
      ) : c.status === "cancelled" ? (
        <InfoStrip icon={Ban} tone="warning">{t("whatsapp.campaigns.page.cancelledStrip", { reason: c.cancel_reason ?? "—", who: c.cancelled_by_name ?? "—" })}</InfoStrip>
      ) : (
        <InfoStrip icon={PencilLine}>{t("whatsapp.campaigns.page.draftStrip")}</InfoStrip>
      )}
      {c.status !== "cancelled" && tp.status !== "approved" ? (
        <InfoStrip icon={Clock} tone="warning">{t("whatsapp.campaigns.page.templateWaiting", { status: t(`whatsapp.templates.statuses.${tp.status}`) })}</InfoStrip>
      ) : null}
      {c.status !== "cancelled" && c.status !== "approved" && !c.audience_active ? (
        <InfoStrip tone="warning">{t("whatsapp.campaigns.page.audienceOff")}</InfoStrip>
      ) : null}

      <div className={cn("grid gap-4 md:gap-[18px] xl:gap-5", showCounts && "lg:grid-cols-2")}>
        <Panel title={t("whatsapp.campaigns.page.message")} description={t(firstVars ? "whatsapp.campaigns.page.messageFirst" : "whatsapp.campaigns.page.messageSample")}>
          <WhatsAppPreview header={tp.header} body={tp.body} footer={tp.footer} values={firstVars} />
          <p className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            <Link href={`/whatsapp/templates/${tp.id}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{tp.name}</Link>
            <StatusBadge status={TEMPLATE_BADGE[tp.status]} label={t(`whatsapp.templates.statuses.${tp.status}`)} />
          </p>
        </Panel>
        {showCounts ? <Panel title={t(fixed ? "whatsapp.campaigns.page.fixedCounts" : "whatsapp.campaigns.page.liveCounts")}
          description={t(fixed ? "whatsapp.campaigns.page.fixedCountsBody" : "whatsapp.campaigns.page.liveCountsBody")}>
          <FigureList size="md" className="grid-cols-2" items={[
            [t("whatsapp.audiences.canMessage"), formatCount(eligible)],
            [t("whatsapp.campaigns.page.daysNeeded"), eligible > 0 ? t(daysToSend(eligible) === 1 ? "whatsapp.campaigns.daysShortOne" : "whatsapp.campaigns.daysShort", { n: daysToSend(eligible), limit: DAILY_LIMIT }) : "—"],
          ]} />
          {excluded ? (
            <dl className="mt-4 grid gap-1.5 border-t border-border/60 pt-3 text-[13px]">
              <dt className="font-semibold text-muted-foreground">{t("whatsapp.audiences.leftOut")}</dt>
              {CAMPAIGN_EXCLUSIONS.map((r) => (
                <div key={r} className="flex justify-between gap-3">
                  <dd className="text-muted-foreground">{t(`whatsapp.campaigns.excluded.${r}`)}</dd>
                  <dd className="font-semibold tabular-nums">{formatCount(excluded[r] ?? 0)}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </Panel> : null}
      </div>

      <Panel title={t("whatsapp.campaigns.page.details")}>
        <FigureList size="md" className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-3" items={[
          [t("whatsapp.campaigns.col.group"), group],
          [t("whatsapp.campaigns.col.audience"), c.audience_name],
          [t("whatsapp.campaigns.col.when"), sendText],
          [t("whatsapp.campaigns.page.createdBy"), `${c.created_by_name ?? "—"} · ${when(c.created_at)}`],
          [t("whatsapp.campaigns.page.submittedBy"), c.submitted_at ? `${c.submitted_by_name ?? "—"} · ${when(c.submitted_at)}` : "—"],
          [t("whatsapp.campaigns.page.decidedBy"), c.decided_at ? `${c.decided_by_name ?? "—"} · ${when(c.decided_at)}` : "—"],
        ]} />
        <p className="mt-4 border-t border-border/60 pt-3 text-[13px] text-muted-foreground">
          <Link href={`/whatsapp/audiences/${c.audience_id}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{t("whatsapp.campaigns.page.openAudience")}</Link>
          {c.copied_from ? (
            <>
              {" · "}
              <Link href={`/whatsapp/campaigns/${c.copied_from}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{t("whatsapp.campaigns.page.openSource")}</Link>
            </>
          ) : null}
        </p>
      </Panel>

      {people ? (
        <Panel title={t("whatsapp.campaigns.page.people")} description={t("whatsapp.campaigns.page.peopleBody")}>
          <nav aria-label={t("whatsapp.campaigns.page.people")} className="mb-3 flex gap-1 border-b border-border">
            {([[false, "whatsapp.campaigns.page.willGet"], [true, "whatsapp.campaigns.page.leftOutList"]] as const).map(([left, label]) => (
              <Link key={label} href={left ? `/whatsapp/campaigns/${id}?list=left` : `/whatsapp/campaigns/${id}`} aria-current={left === leftOutTab ? "page" : undefined}
                className={cn("-mb-px border-b-2 px-3 pt-1.5 pb-2 text-sm font-semibold", left === leftOutTab ? "border-brand-highlight text-brand-link" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {t(label)}
              </Link>
            ))}
          </nav>
          {people.rows.length === 0 ? (
            <Empty text={t("whatsapp.campaigns.page.nobody")} />
          ) : (
            <>
              <Table className="min-w-[640px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("whatsapp.campaigns.page.person")}</TableHead>
                    <TableHead>{t("whatsapp.campaigns.page.phone")}</TableHead>
                    <TableHead>{t("whatsapp.campaigns.page.record")}</TableHead>
                    <TableHead>{t(leftOutTab ? "whatsapp.campaigns.page.why" : "whatsapp.campaigns.page.state")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {people.rows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-semibold">{r.full_name}</TableCell>
                      <TableCell className="tabular-nums">{r.phone ? displayPhone(r.phone) : "—"}</TableCell>
                      <TableCell className="whitespace-normal text-muted-foreground">{r.detail ?? "—"}</TableCell>
                      <TableCell>{r.excluded ? t(`whatsapp.campaigns.excluded.${r.excluded}`) : t(r.status === "cancelled" ? "whatsapp.campaigns.page.stateCancelled" : "whatsapp.campaigns.page.stateWaiting")}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {people.count > people.rows.length ? (
                <p className="mt-3 text-xs text-muted-foreground">{t("whatsapp.campaigns.page.firstOf", { shown: formatCount(people.rows.length), n: formatCount(people.count) })}</p>
              ) : null}
            </>
          )}
        </Panel>
      ) : null}

      <Panel title={t("whatsapp.campaigns.page.history")}>
        <ol className="flex flex-col">
          {events.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border/60 py-2.5 text-sm first:pt-0 last:border-b-0 last:pb-0">
              <span className="font-semibold break-words">{historyLine(e)}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{`${when(e.occurred_at)}${e.actor ? ` · ${e.actor}` : ""}`}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

export default function CampaignPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <PageShell title={t("whatsapp.campaigns.title")} fallback={<DetailSkeleton />}>
      <Detail params={params} searchParams={searchParams} />
    </PageShell>
  );
}
