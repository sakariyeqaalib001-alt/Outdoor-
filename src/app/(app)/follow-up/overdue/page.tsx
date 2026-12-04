import type { Metadata } from "next";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listOverdue, refreshFollowUps } from "@/server/follow-up/queries";
import { FollowUpTable } from "../follow-up-table";
import { FollowUpShell } from "../follow-up-shell";

export const metadata: Metadata = { title: t("followUp.tabOverdue") };

/** Overdue list (FR-FUP-06, UAT-24): items with no outcome after their due month ended — Not Reviewed. */
async function Overdue() {
  await refreshFollowUps();
  const [rows, access] = await Promise.all([listOverdue(), getAccess()]);
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {rows.length === 1 ? t("followUp.overdueIntroOne") : t("followUp.overdueIntro", { count: String(rows.length) })}
      </p>
      <FollowUpTable rows={rows} canUpdate={can(access, "followup.update")} showMonth empty={t("followUp.noOverdue")} />
      <p className="text-xs text-muted-foreground">{t("followUp.overdueWhereRecorded")}</p>
    </div>
  );
}

export default function OverduePage() {
  return (
    <FollowUpShell>
      <Overdue />
    </FollowUpShell>
  );
}
