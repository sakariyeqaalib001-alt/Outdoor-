import Link from "next/link";
import { formatBusinessDate, formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import type { ContactContext } from "@/server/whatsapp/inbox";

const Line = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{label}</span><span className="text-right font-semibold">{value}</span></div>
);
const LINK = "font-semibold text-brand-link underline-offset-4 hover:underline";

/** What our records say about this number (W6): read each time, never copied into the Inbox. */
export function ContextPanel({ context: x }: { context: ContactContext }) {
  const s = x.sale;
  return (
    <aside className="flex flex-col gap-3 rounded-[12px] border border-border bg-card p-4 text-[13px]" aria-label={t("whatsapp.inbox.context.title")}>
      <h3 className="text-sm font-semibold normal-case">{t("whatsapp.inbox.context.title")}</h3>
      {x.opted_out ? <p className="rounded-md bg-destructive/10 px-2 py-1.5 font-semibold text-destructive">{t("whatsapp.inbox.context.optedOut")}</p> : null}
      <section className="grid gap-0.5">
        <p className="font-semibold text-muted-foreground">{t("whatsapp.inbox.context.customer")}</p>
        {x.customer ? (
          <>
            <Line label={t("whatsapp.inbox.context.name")} value={x.customer.name} />
            {s ? (
              <>
                <Line label={t("whatsapp.inbox.context.product")} value={s.product} />
                <Line label={t("whatsapp.inbox.context.branch")} value={`${s.branch} · ${s.city}`} />
                <Line label={t("whatsapp.inbox.context.sold")} value={s.approved_at ? formatBusinessDateTime(new Date(s.approved_at)) : t("whatsapp.inbox.context.pendingSale")} />
                <Line label={t("whatsapp.inbox.context.paidUntil")} value={s.paid_until ? formatBusinessDate(new Date(`${s.paid_until}T12:00:00Z`)) : "—"} />
                <Line label={t("whatsapp.inbox.context.followUp")} value={s.follow_up ? t(`whatsapp.inbox.context.outcomes.${s.follow_up}` as MessageKey) : "—"} />
              </>
            ) : null}
          </>
        ) : <p className="text-muted-foreground">{t("whatsapp.inbox.context.noCustomer")}</p>}
      </section>
      {x.leads.length ? (
        <section className="grid gap-1 border-t border-border/60 pt-2">
          <p className="font-semibold text-muted-foreground">{t("whatsapp.inbox.context.leads")}</p>
          {x.leads.map((l) => (
            <p key={l.id}><Link href={`/leads/${l.id}`} className={LINK}>{l.lead_no}</Link> · {l.name} · {t(`whatsapp.inbox.context.leadOutcomes.${l.outcome}` as MessageKey)}</p>
          ))}
        </section>
      ) : null}
      {x.vouchers.length ? (
        <section className="grid gap-1 border-t border-border/60 pt-2">
          <p className="font-semibold text-muted-foreground">{t("whatsapp.inbox.context.vouchers")}</p>
          {x.vouchers.map((v) => <p key={v.id}><span className="font-semibold tabular-nums">{v.code}</span> · {v.campaign} · {t(`whatsapp.inbox.context.voucherStatuses.${v.status}` as MessageKey)}</p>)}
        </section>
      ) : null}
      {x.campaigns.length ? (
        <section className="grid gap-1 border-t border-border/60 pt-2">
          <p className="font-semibold text-muted-foreground">{t("whatsapp.inbox.context.campaigns")}</p>
          {x.campaigns.map((c) => <p key={`${c.id}-${c.sent_at}`}><Link href={`/whatsapp/campaigns/${c.id}`} className={LINK}>{c.name}</Link> · {formatBusinessDate(new Date(c.sent_at))}</p>)}
        </section>
      ) : null}
    </aside>
  );
}
