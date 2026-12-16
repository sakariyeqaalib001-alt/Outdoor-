import { createSupabaseServerClient } from "@/lib/supabase/server";
import { exportAllowed, isRateLimitError, rateLimited } from "@/server/exports/rate";
import { getAdjustments, getLines, getRun } from "@/server/payroll/queries";
import { payrollPdf, payrollXlsx, payslipPdf } from "@/server/payroll/sheet";

/**
 * Payroll downloads (Phase 16, FR-PAY-15): GET /api/payroll/<YYYY-MM-01>?format=xlsx|pdf (the sheet, payroll.read all)
 * or ?format=payslip&user=<id> (one person: Finance / Auditor / Super Admin, or the person once the month is final).
 * public.log_payroll_export checks the permission and writes the export log before anything is sent; RLS limits the lines.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, ctx: { params: Promise<{ month: string }> }) {
  const { month } = await ctx.params;
  const url = new URL(request.url);
  const format = url.searchParams.get("format");
  const user = url.searchParams.get("user");
  if (!/^\d{4}-\d{2}-01$/.test(month) || !["xlsx", "pdf", "payslip"].includes(format ?? "") || (format === "payslip" && !UUID.test(user ?? ""))) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return Response.json({ error: "not_configured" }, { status: 503 });
  if (!(await exportAllowed(supabase))) return rateLimited();

  try {
    const run = await getRun(month);
    if (!run) return Response.json({ error: "not_found" }, { status: 404 });
    const lines = await getLines(run.id);
    const chosen = format === "payslip" ? lines.filter((l) => l.user_id === user) : lines;
    if (format === "payslip" && chosen.length === 0) return Response.json({ error: "not_found" }, { status: 404 });

    const { error } = await supabase.rpc("log_payroll_export", {
      p_month: month, p_format: format === "xlsx" ? "xlsx" : "pdf", p_user: format === "payslip" ? user : null, p_rows: chosen.length,
    });
    if (error && isRateLimitError(error.message)) return rateLimited();
    if (error) return Response.json({ error: "forbidden" }, { status: 403 });

    const now = new Date();
    const stamp = `${month.slice(0, 7)}${run.status === "finalized" ? "" : "-draft"}`;
    if (format === "xlsx") {
      const bytes = await payrollXlsx(lines, month, now);
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="sogasho-payroll-${stamp}.xlsx"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const bytes = format === "pdf"
      ? await payrollPdf(lines, month, now)
      : await payslipPdf(chosen[0], (await getAdjustments(run.id)).filter((a) => a.user_id === user), month, now);
    const name = format === "pdf" ? `sogasho-payroll-${stamp}.pdf` : `sogasho-payslip-${stamp}-${chosen[0].line_no}.pdf`;
    return new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
    });
  } catch {
    console.error(`[payroll] export failed for ${month}`);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
