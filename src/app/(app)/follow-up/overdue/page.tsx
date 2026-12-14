import type { Metadata } from "next";
import { InfoStrip } from "@/components/info-strip";
import { Panel } from "@/components/panel";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { listOverdue, refreshFollowUps } from "@/server/follow-up/queries";
import { getConsents } from "@/server/whatsapp/queries";
import { FollowUpTable } from "../follow-up-table";
import { FollowUpShell } from "../follow-up-shell";

export const metadata: Metadata = { title: t("followUp.tabOverdue") };

/** Overdue list (FR-FUP-06, UAT-24): items with no outcome after their due month ended — Not Reviewed. */
async function Overdue() {
  await refreshFollowUps();
  const [rows, access] = await Promise.all([listOverdue(), getAccess()]);
  const consents = can(access, "followup.update") ? await getConsents("follow_up", rows.map((r) => r.id)) : undefined;
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">
        {rows.length === 1 ? t("followUp.overdueIntroOne") : t("followUp.overdueIntro", { count: String(rows.length) })}
      </p>
      <Panel title={t("followUp.overdueTitle")}>
        <FollowUpTable rows={rows} canUpdate={can(access, "followup.update")} consents={consents} showMonth empty={t("followUp.noOverdue")} />
      </Panel>
      <InfoStrip>{t("followUp.overdueWhereRecorded")}</InfoStrip>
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
