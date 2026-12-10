import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { t } from "@/lib/i18n";
import { listRules } from "@/server/audit/queries";
import { can, getAccess } from "@/server/auth/access";
import { AuditShell } from "../audit-shell";
import { RulesEditor } from "./rules-editor";

export const metadata: Metadata = { title: t("audit.tabRules") };

/** Audit rules: on/off and thresholds (SDD §11.2). Super Admin changes them; every change is logged. */
async function Rules() {
  const access = await getAccess();
  if (!can(access, ["audit.read", "settings.manage"])) return <AccessDenied />;
  const rules = await listRules();
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("audit.rulesIntro")}</p>
      <RulesEditor rules={rules} canEdit={can(access, "settings.manage")} />
    </div>
  );
}

export default function RulesPage() {
  return (
    <AuditShell>
      <Rules />
    </AuditShell>
  );
}
