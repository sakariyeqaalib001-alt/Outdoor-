"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock, Ticket } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { palette } from "@/lib/brand";
import { formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { createCampaign, updateCampaign, type CampaignBranches, type VoucherResult } from "@/server/vouchers/actions";
import type { BranchOption } from "@/server/vouchers/redeem-queries";

type Offer = { id: string; name: string; is_active: boolean };
type CustomerType = "all" | "new" | "existing" | "expired";
export type CampaignValues = { name: string; customer_type: CustomerType; voucher_type_id: string; start_date: string; expiry_date: string };

const CUSTOMER_TYPES = ["all", "new", "existing", "expired"] as const;
const CHOICE =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-not-allowed has-disabled:opacity-60";
const RADIO = "mt-0.5 size-5 shrink-0 accent-[#047B95]";

/** Whole days from start to expiry, both included ("2027-03-01" → "2027-03-31" = 31). */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;

/**
 * New or edit a voucher campaign (V1, D-58), laid out like New Sale: sections on the left, a sticky summary with the
 * main button on the right. Customer type and offer are fixed once a voucher has left stock (`locked`).
 */
export function CampaignForm({ offers, campaign, locked = false, branches, accepted }: {
  offers: Offer[]; campaign?: CampaignValues & { id: string }; locked?: boolean; branches: BranchOption[]; accepted?: CampaignBranches;
}) {
  const router = useRouter();
  const editing = Boolean(campaign);
  const [v, setV] = useState<CampaignValues>(
    campaign ?? { name: "", customer_type: "new", voucher_type_id: offers.find((o) => o.is_active)?.id ?? "", start_date: "", expiry_date: "" },
  );
  const [quantity, setQuantity] = useState("");
  const [where, setWhere] = useState<CampaignBranches>(accepted ?? { all: true, ids: [] });
  const toggle = (id: string, on: boolean) => setWhere((w) => ({ ...w, ids: on ? [...w.ids, id] : w.ids.filter((x) => x !== id) }));
  const [result, setResult] = useState<VoucherResult>({});
  const [pending, start] = useTransition();
  const set = (p: Partial<CampaignValues>) => setV((x) => ({ ...x, ...p }));

  const n = Number(quantity);
  const datesOk = Boolean(v.start_date && v.expiry_date && v.expiry_date >= v.start_date);
  const branchesOk = where.all || where.ids.length > 0;
  const ready = v.name.trim().length >= 3 && Boolean(v.voucher_type_id) && datesOk && branchesOk && (editing || (n >= 1 && n <= 50000));
  const offer = offers.find((o) => o.id === v.voucher_type_id);
  const shownOffers = offers.filter((o) => o.is_active || o.id === v.voucher_type_id);

  const submit = () =>
    start(async () => {
      const r = editing ? await updateCampaign(campaign!.id, v, where) : await createCampaign({ ...v, quantity: n }, where);
      setResult(r);
      if (r.ok || r.id) router.push(`/vouchers/${editing ? campaign!.id : r.id}`);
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
        <InfoStrip icon={editing ? Lock : Ticket}>{t(editing ? "vouchers.form.editIntro" : "vouchers.form.newIntro")}</InfoStrip>

        <Panel title={t("vouchers.form.campaignSection")}>
          <div className="grid gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="vc-name">{t("vouchers.name")}</Label>
              <Input id="vc-name" required maxLength={120} value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder={t("vouchers.nameHint")} className="h-11 md:h-9" />
            </div>
            {!editing ? (
              <div className="space-y-1.5">
                <Label htmlFor="vc-qty">{t("vouchers.quantity")}</Label>
                <Input
                  id="vc-qty"
                  required
                  inputMode="numeric"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value.replace(/\D/g, "").slice(0, 5))}
                  aria-describedby="vc-qty-hint"
                  className="h-11 tabular-nums md:h-9"
                />
                <p id="vc-qty-hint" className="text-xs text-muted-foreground">{t("vouchers.quantityHint")}</p>
              </div>
            ) : null}
          </div>
        </Panel>

        <Panel title={t("vouchers.form.customersSection")} description={locked ? t("vouchers.termsLockedHint") : t("vouchers.form.customersBody")}>
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={locked}>
            <legend className="sr-only">{t("vouchers.customerType")}</legend>
            {CUSTOMER_TYPES.map((c) => (
              <label key={c} className={CHOICE}>
                <input type="radio" name="customerType" checked={v.customer_type === c} onChange={() => set({ customer_type: c })} className={RADIO} />
                <span>
                  <span className="font-semibold">{t(`vouchers.customerTypes.${c}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`vouchers.form.customerHints.${c}`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </Panel>

        <Panel title={t("vouchers.form.offerSection")} description={locked ? undefined : t("vouchers.form.offerBody")}>
          {shownOffers.length === 0 ? (
            <p className="text-sm text-destructive">{t("vouchers.form.noOffers")}</p>
          ) : (
            <fieldset className="grid gap-2 sm:grid-cols-2" disabled={locked}>
              <legend className="sr-only">{t("vouchers.offer")}</legend>
              {shownOffers.map((o) => (
                <label key={o.id} className={CHOICE}>
                  <input type="radio" name="offer" checked={v.voucher_type_id === o.id} onChange={() => set({ voucher_type_id: o.id })} className={RADIO} />
                  <span className="font-semibold">{o.name}</span>
                </label>
              ))}
            </fieldset>
          )}
        </Panel>

        <Panel title={t("vouchers.form.datesSection")} description={t("vouchers.form.datesBody")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="vc-start">{t("vouchers.startDate")}</Label>
              <Input id="vc-start" type="date" required value={v.start_date} onChange={(e) => set({ start_date: e.target.value })} className="h-11 tabular-nums md:h-9" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vc-end">{t("vouchers.expiryDate")}</Label>
              <Input id="vc-end" type="date" required min={v.start_date || undefined} value={v.expiry_date} onChange={(e) => set({ expiry_date: e.target.value })} className="h-11 tabular-nums md:h-9" />
            </div>
          </div>
          {v.start_date && v.expiry_date && !datesOk ? <p className="mt-2 text-xs text-destructive">{t("vouchers.errors.invalid")}</p> : null}
        </Panel>

        <Panel title={t("vouchers.form.branchesSection")} description={t("vouchers.form.branchesBody")}>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="sr-only">{t("vouchers.form.branchesSection")}</legend>
            {([true, false] as const).map((all) => (
              <label key={String(all)} className={CHOICE}>
                <input type="radio" name="branchesAll" checked={where.all === all} onChange={() => setWhere((w) => ({ ...w, all }))} className={RADIO} />
                <span>
                  <span className="font-semibold">{t(all ? "vouchers.form.allBranches" : "vouchers.form.chosenBranches")}</span>
                  <span className="block text-xs text-muted-foreground">{t(all ? "vouchers.form.allBranchesHint" : "vouchers.form.chosenBranchesHint")}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {!where.all ? (
            <fieldset className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <legend className="mb-2 text-xs font-semibold text-muted-foreground">{t("vouchers.form.pickBranches")}</legend>
              {branches.map((b) => (
                <label key={b.id} className={cn(CHOICE, "items-center")}>
                  <Checkbox checked={where.ids.includes(b.id)} onCheckedChange={(on) => toggle(b.id, on === true)} />
                  <span>
                    <span className="font-semibold">{b.name}</span>
                    <span className="block text-xs text-muted-foreground">{b.city}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          ) : null}
          {!branchesOk ? <p className="text-xs text-destructive">{t("vouchers.form.branchesRequired")}</p> : null}
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t(editing ? "vouchers.form.summaryEdit" : "vouchers.form.summaryNew")}</p>
            <p
              className="text-[30px] leading-[1.1] font-semibold tracking-[-0.01em] text-foreground tabular-nums"
              style={!editing && !n ? { color: palette.gray500 } : undefined}
            >
              {editing ? v.name.trim() || "—" : n ? n.toLocaleString("en-US") : "—"}
            </p>
          </div>
          <dl className="grid gap-2 border-t border-border/60 pt-4 text-[13px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.form.forLabel")}</dt>
              <dd className="text-right font-semibold">{t(`vouchers.customerTypes.${v.customer_type}`)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.form.offerLabel")}</dt>
              <dd className="text-right font-semibold">{offer?.name ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.verify.acceptedAt")}</dt>
              <dd className="text-right font-semibold">
                {where.all ? t("vouchers.form.allBranches") : t(where.ids.length === 1 ? "vouchers.form.branchesOne" : "vouchers.form.branchesN", { n: where.ids.length })}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t("vouchers.form.validLabel")}</dt>
              <dd className="text-right font-semibold tabular-nums">
                {datesOk ? t("vouchers.form.validValue", { from: formatDateOnly(v.start_date), to: formatDateOnly(v.expiry_date), days: daysBetween(v.start_date, v.expiry_date) }) : "—"}
              </dd>
            </div>
          </dl>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending || !ready} className="h-11 w-full md:h-10">
              {pending ? t("vouchers.saving") : t(editing ? "vouchers.save" : "vouchers.createAndGenerate")}
            </Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => router.push(editing ? `/vouchers/${campaign!.id}` : "/vouchers")} className="h-11 w-full md:h-10">
              {t("vouchers.cancel")}
            </Button>
          </div>
        </section>
        <FormMessage error={result.error} />
        {!editing ? <p className="text-center text-xs text-muted-foreground">{t("vouchers.form.summaryNote")}</p> : null}
      </div>
    </form>
  );
}
