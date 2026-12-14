import { t } from "@/lib/i18n";

/**
 * "Customer agreed to receive WhatsApp messages from SOGASHO" (WhatsApp W1, D-60) on New Sale, New Lead / Edit Lead
 * and voucher hand-out. Unticked by default and never required; an opt-out always wins over it.
 */
export function WhatsAppConsentBox({ id, checked, onChange }: { id: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
    >
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
      <span>
        <span className="font-semibold">{t("whatsapp.consent.label")}</span>
        <span className="block text-xs text-muted-foreground">{t("whatsapp.consent.hint")}</span>
      </span>
    </label>
  );
}

/** The kept answer as words: Agreed · Did not agree · Not asked. */
export const consentText = (value: boolean | null) =>
  t(value === true ? "whatsapp.consent.agreed" : value === false ? "whatsapp.consent.declined" : "whatsapp.consent.notAsked");
