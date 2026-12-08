import Link from "next/link";
import { Download } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { t } from "@/lib/i18n";
import { FILTER_ROLES, queryString, type ListQuery } from "@/lib/kobo-list";
import { answerLabel, answerOf, formatPhone, offerTag, type Role, type SurveyModel } from "@/lib/kobo-model";
import type { SubmissionRow } from "@/server/kobo/dashboard";
import { when } from "./parts";
import { VerifyCells, type VerifyRow } from "./verify-cells";
import type { FilterSelect } from "./survey-filters";

/** Shared table of the submissions and leads lists (Phase 18b). Columns follow the survey's own questions. */

export const PAGE_SIZE = 50;

const COLUMNS: Role[][] = [["name", "businessName"], ["phone"], ["district", "zone"], ["area", "businessType", "branch"], ["customerType"], ["provider"], ["service"], ["spend"], ["enumerator"]];

export function listColumns(model: SurveyModel): Role[] {
  return COLUMNS.map((group) => group.find((r) => model.roles[r])).filter((r): r is Role => Boolean(r));
}

export function filterSelects(model: SurveyModel, q: ListQuery, skip: Role[] = []): FilterSelect[] {
  return FILTER_ROLES.filter((r) => model.roles[r] && model.roles[r]!.choices.size > 0 && !skip.includes(r)).map((role) => {
    const info = model.roles[role]!;
    return {
      name: `f_${role}`,
      label: t(`surveys.roles.${role}`),
      value: q.roles[role] ?? "",
      options: [...info.choices].map(([value, label]) => ({ value, label })),
    };
  });
}

export function cellValue(model: SurveyModel, data: Record<string, unknown>, role: Role): string {
  const v = answerOf(model, data, role);
  if (role === "phone") return formatPhone(v);
  return answerLabel(model.roles[role], v);
}

/** The CRM verification columns (Phase 18c, D-54) — on the Submissions page only. */
export type VerifyColumns = { project: string; rows: Map<string, VerifyRow>; branches: { id: string; name: string }[]; canEdit: boolean };

const VERIFY_HEADS = ["crmTitle", "formerTitle", "indexTitle", "branchTitle"] as const;

const EMPTY_VERIFY: VerifyRow = {
  values: { crm_status: "", former_history: "", index_number: "", branch: "" },
  meta: { crm_status: "", former_history: "", index_number: "", branch: "" },
  competitor: false,
};

export function SubmissionTable({ model, rows, base, leads, verify }: { model: SurveyModel; rows: SubmissionRow[]; base: string; leads?: boolean; verify?: VerifyColumns }) {
  const cols = listColumns(model);
  // The four verification columns go after Monthly spend, before Enumerator (owner's layout).
  const at = cols.includes("enumerator") ? cols.indexOf("enumerator") : cols.length;
  const extra = verify ? VERIFY_HEADS.length : 0;
  return (
    <div className="-mx-4 -mb-4 overflow-x-auto border-t">
      <Table className={verify ? "min-w-[1700px]" : "min-w-[1000px]"}>
        <TableHeader>
          <TableRow>
            <TableHead>{t("surveys.list.submitted")}</TableHead>
            {leads && model.roles.offer ? <TableHead>{t("surveys.list.lead")}</TableHead> : null}
            {cols.slice(0, at).map((r) => <TableHead key={r}>{t(`surveys.roles.${r}`)}</TableHead>)}
            {verify ? VERIFY_HEADS.map((h) => <TableHead key={h}>{t(`surveys.verify.${h}`)}</TableHead>) : null}
            {cols.slice(at).map((r) => <TableHead key={r}>{t(`surveys.roles.${r}`)}</TableHead>)}
            <TableHead><span className="sr-only">{t("surveys.list.flags")}</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow><TableCell colSpan={cols.length + 3 + extra} className="py-8 text-center text-muted-foreground">{t("surveys.list.none")}</TableCell></TableRow>
          ) : rows.map((s) => {
            const tag = leads ? offerTag(model, s.data) : null;
            const cell = (r: Role) => (
              <TableCell key={r} className={r === "phone" ? "whitespace-nowrap tabular-nums" : "max-w-48"}>{cellValue(model, s.data, r) || "—"}</TableCell>
            );
            return (
              <TableRow key={s.id} className={s.deleted_in_kobo || s.is_test ? "text-muted-foreground" : undefined}>
                <TableCell className="whitespace-nowrap tabular-nums">
                  <Link href={`${base}/submissions/${s.id}`} className="font-semibold text-foreground underline-offset-4 hover:underline">{when(s.submitted_at)}</Link>
                  <span className="block text-xs text-muted-foreground">#{s.kobo_id}</span>
                </TableCell>
                {leads && model.roles.offer ? (
                  <TableCell>{tag ? <StatusBadge status={tag === "yes" ? "approved" : "pending"} label={t(`surveys.leads.tag.${tag}`)} /> : "—"}</TableCell>
                ) : null}
                {cols.slice(0, at).map((r) => cell(r))}
                {verify ? (
                  <VerifyCells project={verify.project} id={s.id} branches={verify.branches} canEdit={verify.canEdit}
                    row={verify.rows.get(s.id) ?? EMPTY_VERIFY} />
                ) : null}
                {cols.slice(at).map((r) => cell(r))}
                <TableCell className="whitespace-nowrap">
                  <div className="flex flex-wrap gap-1">
                    {s.is_test ? <StatusBadge status="reversed" label={t("surveys.list.test")} /> : null}
                    {s.deleted_in_kobo ? <StatusBadge status="expire" label={t("surveys.list.deleted")} /> : null}
                    {s.edits > 0 ? <StatusBadge status="flagged" label={t("surveys.list.edited")} /> : null}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

export function Pager({ path, q, total, lead }: { path: string; q: ListQuery; total: number; lead?: boolean }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  const link = (page: number) => `${path}${queryString(q, { page: String(page) }, { lead })}`;
  return (
    <nav aria-label={t("surveys.list.pages")} className="flex items-center justify-between gap-3 pt-6 text-sm">
      <span className="text-muted-foreground">{t("surveys.list.pageOf", { page: q.page, pages })}</span>
      <div className="flex gap-2">
        {q.page > 1 ? <Button asChild size="sm" variant="outline"><Link href={link(q.page - 1)}>{t("surveys.list.previous")}</Link></Button> : null}
        {q.page < pages ? <Button asChild size="sm" variant="outline"><Link href={link(q.page + 1)}>{t("surveys.list.next")}</Link></Button> : null}
      </div>
    </nav>
  );
}

export function ExportButtons({ project, kind, q, canExport }: { project: string; kind: "submissions" | "leads"; q: ListQuery; canExport: boolean }) {
  if (!canExport) return null;
  const href = (format: string) => `/api/surveys/${project}/export${queryString(q, { kind, format }, { lead: kind === "leads" })}`;
  return (
    <div className="flex gap-2">
      <Button asChild size="sm" variant="outline"><a href={href("xlsx")}><Download aria-hidden="true" />{t("surveys.export.xlsx")}</a></Button>
      <Button asChild size="sm" variant="outline"><a href={href("csv")}><Download aria-hidden="true" />{t("surveys.export.csv")}</a></Button>
    </div>
  );
}
