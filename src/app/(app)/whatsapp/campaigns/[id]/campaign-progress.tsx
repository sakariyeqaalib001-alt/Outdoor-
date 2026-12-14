import { formatCount } from "@/components/dashboard/parts";
import { Panel } from "@/components/panel";
import { formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { CampaignBlock, CampaignProgress as Progress, CampaignStatus, SenderState } from "@/lib/whatsapp-campaigns";

const when = (v: string | null) => (v ? formatBusinessDateTime(new Date(v)) : "—");

/** What happens next for an approved / sending campaign, in plain words (W5). */
export function nextStep(status: CampaignStatus, block: CampaignBlock, sender: SenderState, sendAt: string | null, waiting: number): string | null {
  if (status !== "approved" && status !== "sending") return null;
  if (waiting === 0) return t("whatsapp.campaigns.next.finishing");
  if (block === "scheduled") return t("whatsapp.campaigns.next.scheduled", { when: when(sendAt) });
  if (block === "template_waiting") return t("whatsapp.campaigns.next.templateWaiting");
  if (block === "template_problem") return t("whatsapp.campaigns.next.templateProblem");
  if (sender.state === "limit") return t("whatsapp.campaigns.next.limit", { limit: formatCount(sender.daily_limit), when: when(sender.next_free_at) });
  return t(`whatsapp.campaigns.next.${sender.state}` as MessageKey);
}

/** The progress of an approved campaign: a bar and the counts (W5). Colours always come with their words. */
export function CampaignProgressPanel({ progress: p, eligible, next }: { progress: Progress; eligible: number; next: string | null }) {
  const total = Math.max(eligible, 1);
  const parts: [string, number, string][] = [
    ["read", p.read, "bg-primary"],
    ["delivered", p.delivered, "bg-primary/70"],
    ["sentOut", p.accepted + p.sent, "bg-brand-highlight"],
    ["problems", p.failed + p.skipped, "bg-destructive"],
  ];
  const items: [MessageKey, number][] = [
    ["whatsapp.campaigns.progress.waiting", p.waiting],
    ["whatsapp.campaigns.progress.sentOut", p.accepted + p.sent],
    ["whatsapp.campaigns.progress.delivered", p.delivered],
    ["whatsapp.campaigns.progress.read", p.read],
    ["whatsapp.campaigns.progress.failed", p.failed],
    ["whatsapp.campaigns.progress.skipped", p.skipped],
  ];
  return (
    <Panel title={t("whatsapp.campaigns.progress.title")} description={t("whatsapp.campaigns.progress.body", { out: formatCount(p.out), n: formatCount(eligible) })}>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img"
        aria-label={t("whatsapp.campaigns.progress.bar", { out: formatCount(p.out), n: formatCount(eligible) })}>
        {parts.map(([key, n, colour]) => (n > 0 ? <span key={key} className={cn("h-full", colour)} style={{ width: `${(n / total) * 100}%` }} /> : null))}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        {items.map(([key, n]) => (
          <div key={key} className="flex flex-col gap-0.5">
            <dt className="text-[13px] text-muted-foreground">{t(key)}</dt>
            <dd className="text-base font-semibold tabular-nums">{formatCount(n)}</dd>
          </div>
        ))}
      </dl>
      {p.retrying > 0 ? <p className="mt-3 text-[13px] text-muted-foreground">{t("whatsapp.campaigns.progress.retrying", { n: formatCount(p.retrying) })}</p> : null}
      {next ? <p className="mt-3 border-t border-border/60 pt-3 text-[13.5px] font-semibold">{next}</p> : null}
    </Panel>
  );
}
