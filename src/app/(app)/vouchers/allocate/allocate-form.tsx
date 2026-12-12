"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserCheck } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { palette } from "@/lib/brand";
import { formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { allocateVouchers, type VoucherResult } from "@/server/vouchers/actions";

type Campaign = { campaign_id: string; name: string; voucher_type: string; customer_type: string; expiry_date: string; unallocated: number };
type Agent = { id: string; full_name: string; team_name: string | null };

const CHOICE =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50";
const fmt = (n: number) => n.toLocaleString("en-US");

/** Allocate the next N in-stock cards of a campaign to an agent (V2, D-58). Laid out like New Sale. */
export function AllocateForm({ campaigns, agents, initialCampaign }: { campaigns: Campaign[]; agents: Agent[]; initialCampaign?: string }) {
  const router = useRouter();
  const [campaignId, setCampaignId] = useState(campaigns.find((c) => c.campaign_id === initialCampaign)?.campaign_id ?? campaigns[0]?.campaign_id ?? "");
  const [agentId, setAgentId] = useState("");
  const [count, setCount] = useState("");
  const [result, setResult] = useState<VoucherResult>({});
  const [pending, start] = useTransition();

  const c = campaigns.find((x) => x.campaign_id === campaignId);
  const agent = agents.find((a) => a.id === agentId);
  const n = Number(count);
  const tooMany = Boolean(c && n > c.unallocated);
  const ready = Boolean(c && agent && n >= 1 && !tooMany);

  const submit = () =>
    start(async () => {
      const r = await allocateVouchers(campaignId, agentId, n, agent!.full_name);
      setResult(r);
      if (r.ok) {
        setCount("");
        setAgentId("");
        router.refresh();
      }
    });

  return (
    <form
      className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit();
      }}
    >
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <InfoStrip icon={UserCheck}>{t("vouchers.alloc.intro")}</InfoStrip>

        <Panel title={t("vouchers.alloc.campaignSection")} description={t("vouchers.alloc.campaignBody")}>
          {campaigns.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("vouchers.alloc.noCampaigns")}</p>
          ) : (
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="sr-only">{t("vouchers.alloc.campaignSection")}</legend>
              {campaigns.map((x) => (
                <label key={x.campaign_id} className={CHOICE}>
                  <input type="radio" name="campaign" checked={campaignId === x.campaign_id} onChange={() => setCampaignId(x.campaign_id)} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                  <span className="min-w-0">
                    <span className="block font-semibold">{x.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {t("vouchers.alloc.campaignLine", { offer: x.voucher_type, n: fmt(x.unallocated) })}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </Panel>

        <Panel title={t("vouchers.alloc.agentSection")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="va-agent">{t("vouchers.alloc.agent")}</Label>
              <NativeSelect id="va-agent" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                <option value="">{t("sales.choose")}</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.team_name ? `${a.full_name} · ${a.team_name}` : a.full_name}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="va-count">{t("vouchers.alloc.count")}</Label>
              <Input id="va-count" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 5))}
                aria-describedby="va-count-hint" className="h-11 tabular-nums md:h-9" />
              <p id="va-count-hint" className={cn("text-xs", tooMany ? "text-destructive" : "text-muted-foreground")}>
                {tooMany ? t("vouchers.alloc.tooMany", { n: fmt(c!.unallocated) }) : t("vouchers.alloc.countHint")}
              </p>
            </div>
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("vouchers.alloc.summary")}</p>
            <p className="text-[30px] leading-[1.1] font-semibold tracking-[-0.01em] text-foreground tabular-nums" style={n ? undefined : { color: palette.gray500 }}>
              {n ? fmt(n) : "—"}
            </p>
            <p className="text-[12.5px] text-muted-foreground">{agent ? t("vouchers.alloc.toName", { name: agent.full_name }) : t("vouchers.alloc.chooseAgent")}</p>
          </div>
          <dl className="grid gap-2 border-t border-border/60 pt-4 text-[13px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.form.offerLabel")}</dt>
              <dd className="text-right font-semibold">{c?.voucher_type ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.alloc.validUntil")}</dt>
              <dd className="text-right font-semibold tabular-nums">{c ? formatDateOnly(c.expiry_date) : "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.alloc.stockAfter")}</dt>
              <dd className="text-right font-semibold tabular-nums">{c ? fmt(Math.max(0, c.unallocated - (tooMany ? 0 : n))) : "—"}</dd>
            </div>
          </dl>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending || !ready} className="h-11 w-full md:h-10">{pending ? t("vouchers.saving") : t("vouchers.alloc.submit")}</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => router.push(c ? `/vouchers/${c.campaign_id}` : "/vouchers")} className="h-11 w-full md:h-10">
              {t("vouchers.alloc.toCampaign")}
            </Button>
          </div>
        </section>
        <FormMessage error={result.error} notice={result.ok ? result.message : undefined} />
        <p className="text-center text-xs text-muted-foreground">{t("vouchers.alloc.note")}</p>
      </div>
    </form>
  );
}
