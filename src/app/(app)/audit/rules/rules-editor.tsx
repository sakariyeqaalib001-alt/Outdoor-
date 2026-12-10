"use client";

import { useState, useTransition } from "react";
import { FormMessage } from "@/components/auth/form-message";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isRuleCode, RULE_THRESHOLDS } from "@/lib/audit";
import { t, type MessageKey } from "@/lib/i18n";
import { updateRule, type ActionResult } from "@/server/audit/actions";
import type { RuleRow } from "@/server/audit/queries";

function RuleCard({ rule, canEdit }: { rule: RuleRow; canEdit: boolean }) {
  const fields = isRuleCode(rule.code) ? RULE_THRESHOLDS[rule.code] ?? [] : [];
  const [enabled, setEnabled] = useState(rule.enabled);
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(fields.map((f) => [f.key, String(rule.threshold[f.key] ?? "")])));
  const [result, setResult] = useState<ActionResult>();
  const [pending, start] = useTransition();
  const name = isRuleCode(rule.code) ? t(`audit.rules.${rule.code}.name` as MessageKey) : rule.code;
  const explain = isRuleCode(rule.code) ? t(`audit.rules.${rule.code}.explain` as MessageKey) : "";
  const editable = canEdit && (rule.can_disable || fields.length > 0);

  const save = () =>
    start(async () => {
      const threshold = Object.fromEntries(fields.map((f) => [f.key, Number(values[f.key])]));
      setResult(await updateRule(rule.code, enabled, threshold));
    });

  // Redesign R8: each rule is a titled white box; its on/off state sits in the header, its settings below.
  return (
    <Panel
      title={name}
      description={explain}
      action={<StatusBadge status={rule.enabled ? "active" : "reversed"} label={t(rule.enabled ? "audit.ruleOn" : "audit.ruleOff")} />}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline">{rule.code}</Badge>
        {!rule.can_disable ? <Badge variant="secondary">{t("audit.ruleCore")}</Badge> : null}
        {!rule.opens_case ? <Badge variant="secondary">{t("audit.ruleEventOnly")}</Badge> : null}
      </div>
      {editable ? (
        <div className="flex flex-wrap items-end gap-3 border-t border-border/60 pt-4">
          {rule.can_disable ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2 text-sm font-semibold transition-colors hover:border-input has-[[data-state=checked]]:border-brand-highlight/55 has-[[data-state=checked]]:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50 md:min-h-9">
              <Checkbox checked={enabled} onCheckedChange={(v) => setEnabled(v === true)} />
              {t("audit.ruleEnabled")}
            </label>
          ) : null}
          {fields.map((f) => (
            <div key={f.key} className="grid gap-1.5">
              <Label htmlFor={`${rule.code}-${f.key}`}>{t(f.label)}</Label>
              <Input
                id={`${rule.code}-${f.key}`}
                type="number"
                inputMode="numeric"
                min={f.min}
                max={f.max}
                className="h-11 w-28 tabular-nums md:h-9"
                value={values[f.key]}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
              />
            </div>
          ))}
          <Button className="h-11 md:h-9" disabled={pending} onClick={save}>{t("audit.save")}</Button>
        </div>
      ) : null}
      {result ? <FormMessage error={result.error} notice={result.message} /> : null}
    </Panel>
  );
}

export function RulesEditor({ rules, canEdit }: { rules: RuleRow[]; canEdit: boolean }) {
  return <div className="grid items-start gap-4 md:gap-[18px] xl:grid-cols-2 xl:gap-5">{rules.map((r) => <RuleCard key={r.code} rule={r} canEdit={canEdit} />)}</div>;
}
