"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Clock, Ticket } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { InfoStrip } from "@/components/info-strip";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { palette } from "@/lib/brand";
import { formatDateOnly, formatMonthLabel } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { cn } from "@/lib/utils";
import { amountCollected, freeMonthQualifies, isValidIndex, MONTHS_PAID_MAX, type CustomerType } from "@/lib/sales";
import { submitSale, submitVoucherSale } from "@/server/sales/actions";
import type { SaleFormData } from "@/server/sales/queries";
import type { SalePrefill } from "@/server/vouchers/redeem-queries";
import { WhatsAppConsentBox } from "@/components/whatsapp-consent";

/** One draft per signed-in user on this device, so a draft never carries over to another account. */
const draftKey = (userId: string, voucher?: SalePrefill) =>
  voucher ? `sogasho.outdoor.voucherSaleDraft.v1.${userId}.${voucher.voucher_id}` : `sogasho.outdoor.saleDraft.v2.${userId}`;

/** "+252631234567" → "0631234567", as the agent sees it. */
const localPhone = (e164: string) => (e164.startsWith("+252") ? `0${e164.slice(4)}` : e164);

/** What a sale from a voucher always has (Vouchers V4): customer type, phone, branch and no Free month. */
function voucherFixed(v: SalePrefill): Partial<Values> {
  return { customerType: v.customer_type, phone: localPhone(v.phone), branchId: v.branch_id, freeMonth: false };
}

type Values = {
  customerType: CustomerType;
  fullName: string;
  phone: string;
  index: string;
  cityId: string;
  districtId: string;
  area: string;
  branchId: string;
  productId: string;
  planId: string;
  monthsPaid: number;
  freeMonth: boolean;
  whatsappConsent?: boolean; // W1 (D-60); older drafts on the device do not have it
};
type Draft = { requestId: string; startedMonth: string; values: Values };

/** The sale's city: always the seller's own city, unless they may change it (FR-SALE-03). */
function startingCity(data: SaleFormData): string {
  if (data.myCity) return data.myCity;
  return data.canOverrideCity ? data.cities[0]?.id ?? "" : "";
}

function newDraft(data: SaleFormData, currentMonth: string, voucher?: SalePrefill): Draft {
  const cityId = voucher && data.canOverrideCity ? voucher.city_id : startingCity(data);
  const draft: Draft = {
    requestId: crypto.randomUUID(),
    startedMonth: currentMonth,
    values: {
      customerType: "new",
      fullName: "",
      phone: "",
      index: "",
      cityId,
      districtId: "",
      area: "",
      branchId: data.branches.find((b) => b.city_id === cityId)?.id ?? "",
      productId: "",
      planId: "",
      monthsPaid: 1,
      freeMonth: false,
    },
  };
  if (voucher) draft.values = { ...draft.values, ...voucherFixed(voucher), fullName: voucher.full_name, index: voucher.index ?? "" };
  return draft;
}

function loadDraft(data: SaleFormData, currentMonth: string, voucher?: SalePrefill): Draft {
  try {
    window.localStorage.removeItem("sogasho.outdoor.saleDraft.v1"); // old device-wide draft (before per-user drafts)
    const raw = window.localStorage.getItem(draftKey(data.userId, voucher));
    if (raw) {
      const draft = JSON.parse(raw) as Draft;
      if (draft?.requestId && draft.values) {
        // A seller who may not change the city always gets their own city (and a district of it).
        if (!data.canOverrideCity && draft.values.cityId !== startingCity(data)) {
          const cityId = startingCity(data);
          draft.values = { ...draft.values, cityId, districtId: "", branchId: data.branches.find((b) => b.city_id === cityId)?.id ?? "" };
        }
        if (voucher) draft.values = { ...draft.values, ...voucherFixed(voucher) };
        return draft;
      }
    }
  } catch {
    // Storage unavailable (private mode): start a fresh form.
  }
  return newDraft(data, currentMonth, voucher);
}

/**
 * Sales form (FR-SALE-01…22, FR-FREE-01…04). No date field (D-30). No equipment: the Supervisor records it at
 * approval (D-37). The draft — with its request id, so a
 * retry never creates a second sale (FR-SALE-15) — is kept on this device until the sale is saved.
 */
export function SaleForm({ data, currentMonth, voucher }: { data: SaleFormData; currentMonth: string; voucher?: SalePrefill }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => loadDraft(data, currentMonth, voucher));
  const [result, setResult] = useState<{ error?: string; notice?: string }>({});
  const [pending, startTransition] = useTransition();
  const v = draft.values;

  useEffect(() => {
    try {
      window.localStorage.setItem(draftKey(data.userId, voucher), JSON.stringify(draft));
    } catch {
      // Not saved on this device; the form still works.
    }
  }, [draft, data.userId, voucher]);

  const set = (patch: Partial<Values>) => setDraft((d) => ({ ...d, values: { ...d.values, ...patch } }));

  const products = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of data.plans) seen.set(p.product_id, p.product_code);
    return [...seen].map(([id, code]) => ({ id, code }));
  }, [data.plans]);
  const plans = data.plans.filter((p) => p.product_id === v.productId);
  const plan = data.plans.find((p) => p.id === v.planId);
  const districts = data.districts.filter((d) => d.city_id === v.cityId);
  const branches = [...data.branches].sort((a, b) => Number(b.city_id === v.cityId) - Number(a.city_id === v.cityId) || a.name.localeCompare(b.name));
  const freeOk = plan ? freeMonthQualifies(plan.recharge, data.freeMonthAmount) : false;
  const freeMonth = !voucher && v.freeMonth && freeOk;
  const months = freeMonth ? 2 : v.monthsPaid;
  const total = plan ? amountCollected(plan.recharge, plan.installation, months, freeMonth) : null;

  const reset = () => {
    const fresh = newDraft(data, currentMonth, voucher);
    setDraft(fresh);
    setResult({});
  };

  const submit = () => {
    if (!isValidIndex(v.index)) {
      setResult({ error: t("sales.errors.index") });
      return;
    }
    setResult({});
    startTransition(async () => {
      const payload = {
        client_request_id: draft.requestId,
        customer_type: v.customerType,
        full_name: v.fullName,
        phone: v.phone,
        index: v.index.trim(),
        city_id: v.cityId || null,
        district_id: v.districtId,
        area: v.area,
        branch_id: v.branchId,
        plan_id: v.planId,
        months_paid: months,
        free_month: freeMonth,
      };
      const consent = Boolean(v.whatsappConsent);
      const r = voucher ? await submitVoucherSale(voucher.voucher_id, payload, consent) : await submitSale(payload, consent);
      if (!r.ok) {
        setResult({ error: r.error });
        return;
      }
      try {
        window.localStorage.removeItem(draftKey(data.userId, voucher));
      } catch {
        // ignore
      }
      setDraft(newDraft(data, currentMonth, voucher));
      const note = r.existing ? "existing" : "pending";
      router.push(`/sales/${r.saleId}?saved=${note}`);
    });
  };

  return (
    <form
      className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        {voucher ? (
          <InfoStrip icon={Ticket}>
            {t("vouchers.sale.strip", { code: voucher.code, offer: voucher.offer, branch: voucher.branch, date: formatDateOnly(voucher.deadline) })}
          </InfoStrip>
        ) : (
          <InfoStrip icon={Clock}>{t("sales.formIntro")}</InfoStrip>
        )}
        {draft.startedMonth !== currentMonth ? (
          <FormMessage error={t("sales.monthWarning", { started: formatMonthLabel(draft.startedMonth), current: formatMonthLabel(currentMonth) })} />
        ) : null}

        <Panel title={t("sales.customerSection")}>
          <div className="grid gap-4">
            <fieldset className="grid gap-2">
              <legend className="mb-2 text-sm leading-none font-semibold">{t("sales.customerType")}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {(["new", "retention"] as const).map((type) => (
                  <label
                    key={type}
                    className="flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
                  >
                    <input type="radio" name="customerType" value={type} checked={v.customerType === type} disabled={Boolean(voucher)} onChange={() => set({ customerType: type })} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                    <span>
                      <span className="font-semibold">{t(`sales.types.${type}`)}</span>
                      <span className="block text-xs text-muted-foreground">{t(type === "new" ? "sales.newHint" : "sales.retentionHint")}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="fullName">{t("sales.fullName")}</Label>
              <Input id="fullName" required minLength={2} maxLength={120} autoComplete="off" value={v.fullName} onChange={(e) => set({ fullName: e.target.value })} className="h-11 md:h-9" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="phone">{t("sales.phone")}</Label>
                <Input id="phone" required inputMode="tel" autoComplete="off" readOnly={Boolean(voucher)} value={v.phone} onChange={(e) => set({ phone: e.target.value })} className="h-11 read-only:bg-muted md:h-9" aria-describedby="phone-hint" />
                <p id="phone-hint" className="text-xs text-muted-foreground">{t(voucher ? "vouchers.sale.phoneLocked" : "sales.phoneHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="index">{t("sales.index")}</Label>
                <Input id="index" required inputMode="numeric" maxLength={8} pattern="[0-9]{8}" autoComplete="off" value={v.index} onChange={(e) => set({ index: e.target.value.replace(/\D/g, "") })} className="h-11 tabular-nums md:h-9" aria-describedby="index-hint" />
                <p id="index-hint" className="text-xs text-muted-foreground">{t("sales.indexHint")}</p>
              </div>
            </div>
            <WhatsAppConsentBox id="whatsappConsent" checked={Boolean(v.whatsappConsent)} onChange={(c) => set({ whatsappConsent: c })} />
          </div>
        </Panel>

        <Panel title={t("sales.saleSection")}>
          <div className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cityId">{t("sales.city")}</Label>
                <NativeSelect
                  id="cityId"
                  value={v.cityId}
                  disabled={!data.canOverrideCity}
                  onChange={(e) => set({ cityId: e.target.value, districtId: "", branchId: data.branches.find((b) => b.city_id === e.target.value)?.id ?? v.branchId })}
                  aria-describedby={data.canOverrideCity ? undefined : "city-hint"}
                >
                  {data.cities.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </NativeSelect>
                {!data.canOverrideCity && !data.myCity ? (
                  <p id="city-hint" className="text-xs text-destructive" role="alert">{t("sales.errors.city")}</p>
                ) : !data.canOverrideCity ? (
                  <p id="city-hint" className="text-xs text-muted-foreground">{t("sales.cityLocked")}</p>
                ) : null}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="districtId">{t("sales.district")}</Label>
                <NativeSelect id="districtId" required value={v.districtId} onChange={(e) => set({ districtId: e.target.value })}>
                  <option value="">{t("sales.choose")}</option>
                  {districts.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </NativeSelect>
                {districts.length === 0 ? <p className="text-xs text-destructive">{t("sales.noDistricts")}</p> : null}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="area">{t("sales.area")}</Label>
              <Input id="area" required maxLength={100} value={v.area} onChange={(e) => set({ area: e.target.value })} className="h-11 md:h-9" placeholder={t("sales.areaHint")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branchId">{t("sales.branch")}</Label>
              <NativeSelect id="branchId" required value={v.branchId} disabled={Boolean(voucher)} onChange={(e) => set({ branchId: e.target.value })} aria-describedby="branch-hint">
                <option value="">{t("sales.choose")}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </NativeSelect>
              <p id="branch-hint" className="text-xs text-muted-foreground">{t(voucher ? "vouchers.sale.branchLocked" : "sales.branchHint")}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="productId">{t("sales.productLabel")}</Label>
                <NativeSelect id="productId" required value={v.productId} onChange={(e) => set({ productId: e.target.value, planId: "" })}>
                  <option value="">{t("sales.choose")}</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.code}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="planId">{t("sales.planLabel")}</Label>
                <NativeSelect id="planId" required value={v.planId} disabled={!v.productId} onChange={(e) => set({ planId: e.target.value })}>
                  <option value="">{t("sales.choose")}</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>{`${p.name} — ${formatUSD(p.recharge)}`}</option>
                  ))}
                </NativeSelect>
                {plan ? (
                  <p className="text-xs text-muted-foreground">
                    {t("sales.priceLine", { recharge: formatUSD(plan.recharge), installation: formatUSD(plan.installation) })} · {plan.download_mbps}/{plan.upload_mbps} Mbps
                  </p>
                ) : null}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="monthsPaid">{t("sales.monthsPaid")}</Label>
                <NativeSelect id="monthsPaid" value={String(months)} disabled={freeMonth} onChange={(e) => set({ monthsPaid: Number(e.target.value) })}>
                  {Array.from({ length: MONTHS_PAID_MAX }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <span className="hidden text-xs leading-none font-semibold sm:block">&nbsp;</span>
                <label className="flex min-h-11 items-center gap-2 text-sm md:min-h-9">
                  <input type="checkbox" checked={freeMonth} disabled={!freeOk || Boolean(voucher)} onChange={(e) => set({ freeMonth: e.target.checked })} className="size-5 accent-[#047B95]" />
                  {t("sales.freeMonthOption")}
                </label>
                {voucher ? (
                  <p className="text-xs text-muted-foreground">{t("vouchers.sale.noFreeMonth")}</p>
                ) : plan && !freeOk ? (
                  <p className="text-xs text-muted-foreground">{t("sales.freeMonthNotQualified", { amount: formatUSD(data.freeMonthAmount) })}</p>
                ) : null}
              </div>
            </div>
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        <section className={cn(CARD, PAD, "flex flex-col gap-4")}>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-muted-foreground">{t("sales.total")}</p>
            <p
              className="text-[30px] leading-[1.1] font-semibold tracking-[-0.01em] text-foreground tabular-nums"
              style={total === null ? { color: palette.gray500 } : undefined}
            >
              {total === null ? "—" : formatUSD(total)}
            </p>
            {plan ? (
              <p className="text-[12.5px] text-muted-foreground">
                {t("sales.totalHint", { recharge: formatUSD(plan.recharge), months, installation: formatUSD(plan.installation) })}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-2 border-t border-border/60 pt-4">
            <Button type="submit" disabled={pending} className="h-11 w-full md:h-10">{pending ? t("sales.submitting") : t("sales.submit")}</Button>
            <Button type="button" variant="outline" onClick={reset} disabled={pending} className="h-11 w-full md:h-10">{t("sales.clearDraft")}</Button>
          </div>
        </section>
        <FormMessage error={result.error} notice={result.notice} />
        <p className="text-center text-xs text-muted-foreground">{t("sales.draftSaved")}</p>
      </div>
    </form>
  );
}
