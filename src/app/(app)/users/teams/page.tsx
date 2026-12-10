import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getLookups, listUsers } from "@/server/users/queries";
import { UsersShell } from "../users-shell";
import { TeamsView } from "./teams-view";

export const metadata: Metadata = { title: t("users.tabTeams") };

async function TeamsContent() {
  const access = await getAccess();
  if (!can(access, ["users.read", "teams.manage"])) return <AccessDenied />;
  const [lookups, users] = await Promise.all([getLookups(), listUsers()]);
  return <TeamsView lookups={lookups} users={users} canManage={can(access, "teams.manage")} />;
}

export default function TeamsPage() {
  return (
    <UsersShell title={t("users.teamsTitle")}>
      <TeamsContent />
    </UsersShell>
  );
}
