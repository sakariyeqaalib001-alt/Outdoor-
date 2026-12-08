"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { TableCell } from "@/components/ui/table";
import { t } from "@/lib/i18n";
import { CRM_STATUSES, FORMER_HISTORY, type VerifyField } from "@/lib/kobo-verify";
import { saveVerification, type VerifyResult } from "@/server/kobo/actions";

/**
 * The four CRM verification columns of one submission row (Phase 18c, D-54): CRM Verification Status, Former SOGASHO
 * Customer History, Follow-up Team Index, Assigned Branch. Edited in the row by users with surveys.verify; each
 * change is saved at once and shows who changed it last and when. Kept apart from the Kobo answers.
 */

export type VerifyRow = {
  values: Record<VerifyField, string>;
  /** "Name · date" of the last change per value, or empty. */
  meta: Record<VerifyField, string>;
  /** Former history applies (customer uses Telesom, Bluekom or Soltelco). */
  competitor: boolean;
};

function Meta({ text, result }: { text: string; result?: VerifyResult }) {
  return (
    <>
      {result?.error ? <span role="alert" className="block text-xs text-destructive">{result.error}</span> : null}
      {result?.warning ? <span role="status" className="block text-xs text-foreground">{result.warning}</span> : null}
      {text ? <span className="block text-xs text-muted-foreground">{text}</span> : null}
    </>
  );
}

function useSave(project: string, id: string, field: VerifyField) {
  const router = useRouter();
  const [result, setResult] = useState<VerifyResult>();
  const [pending, start] = useTransition();
  const save = (value: string, onError?: () => void) => start(async () => {
    const r = await saveVerification(project, id, field, value);
    setResult(r);
    if (r.ok) router.refresh();
    else onError?.();
  });
  return { result, pending, save };
}

function SelectCell({ project, id, field, value, meta, options, empty, label }: {
  project: string; id: string; field: VerifyField; value: string; meta: string; options: { value: string; label: string }[]; empty: string; label: string;
}) {
  const { result, pending, save } = useSave(project, id, field);
  const [current, setCurrent] = useState(value);
  return (
    <TableCell className="min-w-44 align-top">
      <NativeSelect aria-label={label} value={current} disabled={pending} className="h-8 text-sm"
        onChange={(e) => { const next = e.target.value; setCurrent(next); save(next, () => setCurrent(value)); }}>
        <option value="">{empty}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </NativeSelect>
      <Meta text={meta} result={result} />
    </TableCell>
  );
}

function IndexCell({ project, id, value, meta, label }: { project: string; id: string; value: string; meta: string; label: string }) {
  const { result, pending, save } = useSave(project, id, "index_number");
  const [draft, setDraft] = useState(value);
  const changed = draft.trim() !== value;
  return (
    <TableCell className="min-w-40 align-top">
      <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); if (changed) save(draft.trim()); }}>
        <Input aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 8))}
          inputMode="numeric" placeholder={t("surveys.verify.indexHint")} disabled={pending} className="h-8 w-28 text-sm tabular-nums" />
        {changed ? (
          <Button type="submit" size="icon" variant="outline" className="size-8" disabled={pending} aria-label={t("surveys.verify.save")}>
            <Check aria-hidden="true" />
          </Button>
        ) : null}
      </form>
      <Meta text={meta} result={result} />
    </TableCell>
  );
}

export function VerifyCells({ project, id, row, branches, canEdit }: {
  project: string; id: string; row: VerifyRow; branches: { id: string; name: string }[]; canEdit: boolean;
}) {
  const crm = CRM_STATUSES.map((v) => ({ value: v, label: t(`surveys.verify.crm.${v}`) }));
  const former = FORMER_HISTORY.map((v) => ({ value: v, label: t(`surveys.verify.former.${v}`) }));
  const branchOptions = branches.map((b) => ({ value: b.id, label: b.name }));
  if (row.values.branch && !branches.some((b) => b.id === row.values.branch)) branchOptions.push({ value: row.values.branch, label: row.values.branch });
  const pending = t("surveys.verify.pending");

  if (!canEdit) {
    const text = (options: { value: string; label: string }[], value: string, empty: string) => options.find((o) => o.value === value)?.label ?? empty;
    return (
      <>
        <TableCell className="align-top">{text(crm, row.values.crm_status, pending)}<Meta text={row.meta.crm_status} /></TableCell>
        <TableCell className="align-top">{row.competitor ? text(former, row.values.former_history, pending) : "—"}<Meta text={row.meta.former_history} /></TableCell>
        <TableCell className="align-top tabular-nums">{row.values.index_number || "—"}<Meta text={row.meta.index_number} /></TableCell>
        <TableCell className="align-top">{text(branchOptions, row.values.branch, t("surveys.verify.unassigned"))}<Meta text={row.meta.branch} /></TableCell>
      </>
    );
  }
  return (
    <>
      <SelectCell project={project} id={id} field="crm_status" value={row.values.crm_status} meta={row.meta.crm_status} options={crm} empty={pending} label={t("surveys.verify.crmTitle")} />
      {row.competitor ? (
        <SelectCell project={project} id={id} field="former_history" value={row.values.former_history} meta={row.meta.former_history} options={former} empty={pending} label={t("surveys.verify.formerTitle")} />
      ) : (
        <TableCell className="align-top">—<Meta text={row.meta.former_history} /></TableCell>
      )}
      <IndexCell project={project} id={id} value={row.values.index_number} meta={row.meta.index_number} label={t("surveys.verify.indexTitle")} />
      <SelectCell project={project} id={id} field="branch" value={row.values.branch} meta={row.meta.branch} options={branchOptions} empty={t("surveys.verify.unassigned")} label={t("surveys.verify.branchTitle")} />
    </>
  );
}
