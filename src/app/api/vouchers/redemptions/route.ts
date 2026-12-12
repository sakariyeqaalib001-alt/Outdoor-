import { businessMonth, formatDateOnly, formatPickLabel, pickedMonth } from "@/lib/dates";
import { t } from "@/lib/i18n";
import type { Column, DataRow } from "@/lib/reports";
import { can, getAccess } from "@/server/auth/access";
import { csvStream, xlsxBuffer } from "@/server/reports/files";
import { filterRedemptions, listBranches, listRedemptions, logRedemptionsExport, pickRange } from "@/server/vouchers/redeem-queries";

/**
 * Branch redemptions download (V5, D-58, T-58): GET /api/vouchers/redemptions?format=xlsx|csv&month=&branch=&q=.
 * Branch Manager (their branch) and Super Admin (every branch, or one) only — the same rows as the Redemptions page,
 * phones masked. public.voucher_redemptions_log_export refuses anyone else, so nothing is sent without an Export Log row.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const col = (key: string, label: string, kind: Column["kind"] = "text"): Column => ({ key, kind, label: label as Column["label"] });
const COLUMNS: Column[] = [
  col("redeemed_at", "vouchers.redemptions.when", "datetime"), col("code", "vouchers.col.code"), col("seq", "vouchers.board.cardNo", "int"),
  col("campaign", "vouchers.give.campaign"), col("offer", "vouchers.offer"), col("customer_name", "vouchers.col.customer"),
  col("phone_masked", "vouchers.board.phone"), col("city", "vouchers.board.city"), col("branch", "vouchers.verify.branch"),
  col("redeemed_by", "vouchers.verify.redeemedBy"), col("agent", "vouchers.verify.givenBy"), col("sale_state", "vouchers.redemptions.sale"),
  col("deadline", "vouchers.board.deadline"),
];

function fileName(format: string, at: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Mogadishu", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(at).map((x) => [x.type, x.value]),
  );
  return `sogasho-voucher-redemptions-${p.year}${p.month}${p.day}-${p.hour}${p.minute}.${format}`;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const format = url.searchParams.get("format");
  if (format !== "csv" && format !== "xlsx") return Response.json({ error: "not_found" }, { status: 404 });
  try {
    const access = await getAccess();
    const all = access.permissions["vouchers.redeem"] === "all";
    if (!can(access, "vouchers.redeem") || !(all || can(access, "vouchers.reverse"))) return Response.json({ error: "forbidden" }, { status: 403 });

    const current = businessMonth(new Date());
    const month = pickedMonth(url.searchParams.get("month") ?? undefined, current, { wholeYear: true });
    const [from, to] = pickRange(month);
    const branchParam = url.searchParams.get("branch");
    const branchName = all && branchParam && UUID.test(branchParam) ? ((await listBranches()).find((b) => b.id === branchParam)?.name ?? null) : null;
    const q = (url.searchParams.get("q") ?? "").slice(0, 60) || undefined;
    const rows = filterRedemptions(await listRedemptions(from, to), branchName, q);

    const filters: Record<string, string> = { month, ...(branchName ? { branch: branchName } : {}), ...(q ? { search: q } : {}) };
    await logRedemptionsExport(format, filters, rows.length);

    const data = {
      columns: COLUMNS,
      rows: rows.map((r): DataRow => ({ ...r, sale_state: t(`vouchers.saleStates.${r.sale_state}`), deadline: formatDateOnly(r.deadline) })),
    };
    const generatedAt = new Date();
    const describe = [`${t("sales.month")}: ${formatPickLabel(month)}`];
    if (branchName) describe.push(`${t("vouchers.verify.branch")}: ${branchName}`);
    if (q) describe.push(`${t("vouchers.board.search")}: ${q}`);
    const header = { title: t("vouchers.redemptions.title"), generatedAt, filters: describe.join(" · ") };
    const headers = { "Content-Disposition": `attachment; filename="${fileName(format, generatedAt)}"`, "Cache-Control": "no-store" };
    if (format === "csv") return new Response(csvStream(data, header), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
    const bytes = await xlsxBuffer(data, header);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
  } catch (error) {
    if (((error as Error).message ?? "").includes("not allowed")) return Response.json({ error: "forbidden" }, { status: 403 });
    console.error("[vouchers] redemptions export failed");
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
