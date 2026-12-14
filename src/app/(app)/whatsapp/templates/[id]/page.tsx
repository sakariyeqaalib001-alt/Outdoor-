import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CircleX, Clock, PauseCircle, PencilLine } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { FormMessage } from "@/components/auth/form-message";
import { FigureList } from "@/components/dashboard/overview";
import { InfoStrip } from "@/components/info-strip";
import { PageShell } from "@/components/layout/page-shell";
import { DetailSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { WhatsAppPreview } from "@/components/whatsapp-preview";
import { formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { can, getAccess } from "@/server/auth/access";
import { metaReady } from "@/server/whatsapp/meta";
import { refreshWaitingTemplates } from "@/server/whatsapp/template-actions";
import { getTemplate, type TemplateEvent } from "@/server/whatsapp/templates";
import { TEMPLATE_BADGE } from "../template-labels";
import { TemplateActions } from "./template-actions";

export const metadata: Metadata = { title: t("whatsapp.templates.title") };

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

const when = (v: string | null) => (v ? formatBusinessDateTime(new Date(v)) : "—");

/** Meta's rejection code in plain words when we know it. */
function reasonText(reason: string | null): string {
  if (!reason) return "—";
  const key = `whatsapp.templates.reasons.${reason}` as MessageKey;
  const text = t(key);
  return text === key ? reason.replace(/_/g, " ").toLowerCase() : text;
}

function historyLine(e: TemplateEvent): string {
  if (e.action === "status") {
    const s = (k: unknown) => t(`whatsapp.templates.statuses.${String(k)}` as MessageKey);
    return t("whatsapp.templates.history.status", { from: s(e.details.from), to: s(e.details.to) });
  }
  if (e.action === "switched_off" && e.details.replaced_by) return t("whatsapp.templates.history.replaced");
  return t(`whatsapp.templates.history.${e.action}` as MessageKey);
}

/** One template (W2, D-60): the header card with its buttons, a strip for its state, the preview, details and history. */
async function Detail({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const access = await getAccess();
  if (!can(access, "whatsapp.templates")) return <AccessDenied />;
  await refreshWaitingTemplates();
  const found = await getTemplate(id);
  if (!found) notFound();
  const { template: tp, events } = found;
  const group = t(`whatsapp.templates.audiences.${tp.audience}`);
  const place = tp.survey ?? tp.city;

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Link href="/whatsapp/templates" className="inline-flex w-fit items-center gap-1.5 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
        <ArrowLeft className="size-4 stroke-2" aria-hidden="true" />{t("whatsapp.templates.back")}
      </Link>
      {query.saved ? <FormMessage notice={t("whatsapp.templates.form.saved")} /> : null}

      <section className={cn(CARD, PAD, "flex flex-col gap-4 shadow-[0_1px_2px_rgb(41_48_51/0.04)]")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-xl leading-tight break-words text-foreground normal-case">{tp.name}</h2>
            <p className="text-[13px] text-muted-foreground">
              {[group, place, t(`whatsapp.templates.categories.${tp.category}`), t(`whatsapp.templates.languages.${tp.language}`)].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {tp.version > 1 ? <Badge variant="secondary">{t("whatsapp.templates.versionShort", { n: tp.version })}</Badge> : null}
            {tp.status === "approved" ? <Badge variant="secondary">{t(tp.is_active ? "whatsapp.templates.on" : "whatsapp.templates.off")}</Badge> : null}
            <StatusBadge status={TEMPLATE_BADGE[tp.status]} label={t(`whatsapp.templates.statuses.${tp.status}`)} />
          </div>
        </div>
        <TemplateActions id={tp.id} status={tp.status} active={tp.is_active} ready={metaReady()}
          summary={{ name: tp.name, group, type: t(`whatsapp.templates.categories.${tp.category}`), language: t(`whatsapp.templates.languages.${tp.language}`) }} />
      </section>

      {tp.status === "rejected" ? (
        <InfoStrip icon={CircleX} tone="warning">{t("whatsapp.templates.page.rejectedStrip", { reason: reasonText(tp.rejected_reason) })}</InfoStrip>
      ) : tp.status === "pending" ? (
        <InfoStrip icon={Clock}>{t("whatsapp.templates.page.pendingStrip")}</InfoStrip>
      ) : tp.status === "paused" || tp.status === "disabled" ? (
        <InfoStrip icon={PauseCircle} tone="warning">{t("whatsapp.templates.page.pausedStrip")}</InfoStrip>
      ) : tp.status === "draft" ? (
        <InfoStrip icon={PencilLine}>{t("whatsapp.templates.page.draftStrip")}</InfoStrip>
      ) : (
        <InfoStrip>{t("whatsapp.templates.page.onHint")}</InfoStrip>
      )}

      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("whatsapp.templates.page.preview")} description={t("whatsapp.templates.form.previewNote")}>
          <WhatsAppPreview header={tp.header} body={tp.body} footer={tp.footer} />
        </Panel>
        <Panel title={t("whatsapp.templates.page.details")}>
          <FigureList size="md" className="grid-cols-1 sm:grid-cols-2" items={[
            [t("whatsapp.templates.col.group"), place ? `${group} · ${place}` : group],
            [t("whatsapp.templates.col.type"), t(`whatsapp.templates.categories.${tp.category}`)],
            [t("whatsapp.templates.col.language"), t(`whatsapp.templates.languages.${tp.language}`)],
            [t("whatsapp.templates.page.version"), String(tp.version)],
            [t("whatsapp.templates.page.metaName"), tp.meta_name ?? "—"],
            [t("whatsapp.templates.page.metaType"), tp.meta_category ? t(`whatsapp.templates.categories.${tp.meta_category === "utility" ? "utility" : "marketing"}`) : "—"],
            [t("whatsapp.templates.page.submittedAt"), when(tp.submitted_at)],
            [t("whatsapp.templates.page.checkedAt"), when(tp.status_checked_at)],
          ]} />
          {tp.copied_from ? (
            <p className="mt-4 border-t border-border/60 pt-3 text-[13px] text-muted-foreground">
              {t("whatsapp.templates.page.copiedFrom")}{" "}
              <Link href={`/whatsapp/templates/${tp.copied_from}`} className="font-semibold text-brand-link underline-offset-4 hover:underline">{t("whatsapp.templates.page.openSource")}</Link>
            </p>
          ) : null}
        </Panel>
      </div>

      <Panel title={t("whatsapp.templates.page.history")}>
        <ol className="flex flex-col">
          {events.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-border/60 py-2.5 text-sm first:pt-0 last:border-b-0 last:pb-0">
              <span className="font-semibold">{historyLine(e)}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{`${when(e.occurred_at)}${e.actor ? ` · ${e.actor}` : ""}`}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

export default function TemplatePage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <PageShell title={t("whatsapp.templates.title")} fallback={<DetailSkeleton />}>
      <Detail params={params} searchParams={searchParams} />
    </PageShell>
  );
}
