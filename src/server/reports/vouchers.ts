import "server-only";
import { t, type MessageKey } from "@/lib/i18n";
import { reportPayload, type Column, type DataRow, type ReportFilters } from "@/lib/reports";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ReportData } from "./data";

/**
 * Reports → Vouchers (V5, D-58, T-58). Totals by campaign / agent / city / branch / print batch, and one row per card.
 * public.report_vouchers and public.report_voucher_cards check the caller (Super Admin every card, a Team Leader their
 * team's), the period or campaign and the filters, and mask phones; nothing is counted here except the redemption rate
 * (redeemed ÷ handed to customers, agreed for V5). Issued, printed, handed out and redeemed stay separate columns.
 */
const PAGE = 1000;
const MAX = 100_000;

const col = (key: string, kind: Column["kind"] = "text", label?: string): Column => ({ key, kind, label: (label ?? `reports.col.${key}`) as MessageKey });

/** The Totals columns: the first two are named after the grouping (Campaign + Dates, Agent + Team, Branch + City, Print batch + Campaign; City alone). */
const DETAIL: Record<string, string | null> = { campaign: "vouchers.col.dates", agent: "reports.col.team", branch: "reports.col.city", batch: "reports.col.campaign", city: null };
const summaryColumns = (group: string): Column[] => [
  col("label", "text", `reports.groups.${group}`),
  ...(DETAIL[group] ? [col("detail", "text", DETAIL[group]!)] : []),
  ...COUNT_COLUMNS,
];
const COUNT_COLUMNS: Column[] = [
  col("cards", "int"), col("printed", "int"), col("in_stock", "int"), col("with_agents", "int"),
  col("handed_out", "int"), col("redeemed", "int"), col("rate", "pct"), col("active", "int"), col("expired", "int"), col("revoked", "int"),
  col("voucher_sales", "int"), col("voucher_sales_approved", "int"),
];
const CARD_COLUMNS: Column[] = [
  col("voucher_code"), col("card_no", "int"), col("campaign"), col("offer"), col("card_state"), col("agent"), col("team"), col("customer_name"),
  col("phone"), col("city"), col("allocated_at", "datetime"), col("distributed_at", "datetime"), col("batches"), col("printed_card"),
  col("redeemed_at", "datetime"), col("redeemed_branch"), col("redeemed_by"), col("sale_state"), col("revoked_at", "datetime"), col("revoke_reason"),
];
const NONE: Record<string, MessageKey> = {
  agent: "reports.vouchers.noAgent", city: "reports.vouchers.noCity", branch: "reports.vouchers.noBranch", batch: "reports.vouchers.noBatch",
  campaign: "reports.vouchers.noCampaign",
};

type Raw = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const rate = (r: Raw) => (n(r.handed_out) > 0 ? Math.round((n(r.redeemed) * 100) / n(r.handed_out)) : null);

function summaryRow(r: Raw, group: string, total = false): DataRow {
  const label = total ? t("reports.total") : ((r.label as string | null) ?? t(NONE[group] ?? "reports.vouchers.noCampaign"));
  const detail = group === "batch" && r.kind === "reprint" ? `${r.detail ?? ""} · ${t("vouchers.dash.reprint")}` : ((r.detail as string | null) ?? null);
  return {
    label, detail: total ? null : detail, cards: n(r.cards), printed: n(r.printed), in_stock: n(r.in_stock), with_agents: n(r.with_agents),
    handed_out: n(r.handed_out), redeemed: n(r.redeemed), rate: rate(r), active: n(r.active), expired: n(r.expired), revoked: n(r.revoked),
    voucher_sales: n(r.sales), voucher_sales_approved: n(r.sales_approved),
  };
}

export async function loadVoucherReport(f: ReportFilters, limit: number): Promise<ReportData> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured");
  const p = reportPayload(f);
  const group = f.group ?? "campaign";
  const [sum, total] = await Promise.all([
    supabase.rpc("report_vouchers", { p, p_group: group }),
    supabase.rpc("report_vouchers", { p, p_group: "total" }),
  ]);
  if (sum.error) throw new Error(sum.error.message);
  if (total.error) throw new Error(total.error.message);

  const cap = Math.min(limit + 1, MAX);
  const cards: Raw[] = [];
  for (let from = 0; from < cap; from += PAGE) {
    const { data, error } = await supabase.rpc("report_voucher_cards", { p }).range(from, Math.min(from + PAGE, cap) - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as Raw[];
    cards.push(...page);
    if (page.length < PAGE) break;
  }

  const summaryRows = ((sum.data ?? []) as Raw[]).map((r) => summaryRow(r, group));
  const t0 = ((total.data ?? []) as Raw[])[0];
  if (t0) summaryRows.push(summaryRow(t0, group, true));

  return {
    summary: { columns: summaryColumns(group), rows: summaryRows },
    main: {
      columns: CARD_COLUMNS,
      rows: cards.slice(0, limit).map((r) => ({
        voucher_code: r.code as string, card_no: n(r.seq), campaign: r.campaign as string, offer: r.offer as string,
        card_state: r.state === "expired" ? t("vouchers.col.expired") : t(`vouchers.statuses.${r.state}` as MessageKey),
        agent: r.agent as string | null, team: r.team as string | null, customer_name: r.customer_name as string | null, phone: r.phone as string | null,
        city: r.city as string | null, allocated_at: r.allocated_at as string | null, distributed_at: r.distributed_at as string | null,
        batches: r.batches as string | null, printed_card: t(r.printed ? "reports.yes" : "reports.no"),
        redeemed_at: r.redeemed_at as string | null, redeemed_branch: r.branch as string | null, redeemed_by: r.redeemed_by as string | null,
        sale_state: r.sale_state ? t(`vouchers.saleStates.${r.sale_state}` as MessageKey) : null,
        revoked_at: r.revoked_at as string | null, revoke_reason: r.revoke_reason as string | null,
      })),
    },
    truncated: cards.length > limit,
  };
}
