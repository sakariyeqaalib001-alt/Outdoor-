import { t } from "@/lib/i18n";
import { fillVariables, SAMPLE_VALUES } from "@/lib/whatsapp-templates";

/**
 * How a template looks on the customer's phone (W2): a message bubble with the title line, the text (variables filled
 * with sample or real values) and the footer. Brand colours only (gray-100 background, white bubble).
 */
export function WhatsAppPreview({ header, body, footer, values = SAMPLE_VALUES }: {
  header?: string | null; body: string; footer?: string | null; values?: Record<string, string>;
}) {
  const text = fillVariables(body, values);
  return (
    <div className="rounded-[12px] bg-muted p-3">
      <div className="ml-auto max-w-[95%] rounded-[10px] rounded-tr-sm bg-white px-3 py-2 text-[13.5px] leading-relaxed text-foreground shadow-[0_1px_1px_rgb(41_48_51/0.08)]">
        {header ? <p className="mb-1 font-semibold">{header}</p> : null}
        <p className="break-words whitespace-pre-line">{text || <span className="text-muted-foreground">{t("whatsapp.templates.form.body")}</span>}</p>
        {footer ? <p className="mt-1.5 text-xs text-muted-foreground">{footer}</p> : null}
      </div>
    </div>
  );
}
