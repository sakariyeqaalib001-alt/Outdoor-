import { businessToday } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { isSurveyProject } from "@/lib/kobo";
import { describeQuery, listParams, parseListQuery } from "@/lib/kobo-list";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { exportAllowed, isRateLimitError, rateLimited } from "@/server/exports/rate";
import { getAllVerifications, getSurveyModel, listAllSubmissions } from "@/server/kobo/dashboard";
import { exportTable, surveyCsv, surveyXlsx } from "@/server/kobo/export";

/**
 * Survey export (Phase 18b): GET /api/surveys/<survey>/export?kind=submissions|leads&format=csv|xlsx&<list filters>.
 * The database decides: survey_list needs surveys.submissions and survey_log_export needs surveys.export — the file is
 * sent only after the export is recorded in export_log (no personal data in the log, only the filters). Submissions
 * exports add the four CRM verification columns (T-49), read through survey_verification_list (surveys.submissions,
 * like survey_list) in batches. Rows are read page by page, so a download is no longer cut at 1,000 rows (T-50).
 */
const MAX_ROWS = 50_000;

export async function GET(request: Request, ctx: { params: Promise<{ key: string }> }) {
  const { key } = await ctx.params;
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  const format = url.searchParams.get("format");
  if (!isSurveyProject(key) || (kind !== "submissions" && kind !== "leads") || (format !== "csv" && format !== "xlsx")) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) return Response.json({ error: "not_configured" }, { status: 503 });
  if (!(await exportAllowed(supabase))) return rateLimited();
  try {
    const model = await getSurveyModel(key);
    const q = parseListQuery(model, Object.fromEntries(url.searchParams));
    const rows = await listAllSubmissions(key, listParams(model, q, businessToday(), { leads: kind === "leads", limit: MAX_ROWS, offset: 0 }), MAX_ROWS);
    const filters = describeQuery(q);
    const { error } = await supabase.rpc("survey_log_export", { p_project: key, p_kind: kind, p_format: format, p_filters: filters, p_rows: rows.length });
    if (error && isRateLimitError(error.message)) return rateLimited();
    if (error) return Response.json({ error: error.message.includes("not allowed") ? "forbidden" : "failed" }, { status: error.message.includes("not allowed") ? 403 : 400 });

    const at = new Date();
    const title = `${t(`surveys.projects.${key}`)} — ${kind === "leads" && q.lead ? t(`surveys.leads.lists.${q.lead}`) : t("surveys.list.title")}`;
    const text = Object.entries(filters).map(([k, v]) => `${k}=${v}`).join(", ");
    const verifications = kind === "submissions" ? await getAllVerifications(key, rows.map((r) => r.id)) : undefined;
    const table = exportTable(model, rows, kind === "leads", verifications);
    const stamp = at.toISOString().slice(0, 16).replace(/[-:T]/g, "");
    const name = `sogasho-${key.replace(/_/g, "-")}-${kind}-${stamp}.${format}`;
    const headers = { "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" };
    if (format === "csv") return new Response(surveyCsv(title, text, table, at), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
    const bytes = await surveyXlsx(title, text, table, at);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } });
  } catch (e) {
    if ((e as Error).message?.includes("not allowed")) return Response.json({ error: "forbidden" }, { status: 403 });
    console.error(`[surveys] export failed for ${key}`);
    return Response.json({ error: "failed" }, { status: 500 });
  }
}
