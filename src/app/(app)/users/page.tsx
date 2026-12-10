import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { ListSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getLookups, listUsers } from "@/server/users/queries";
import { UsersTable } from "./users-table";
import { UsersShell } from "./users-shell";

export const metadata: Metadata = { title: t("nav.users") };

async function UsersContent() {
  const access = await getAccess();
  if (!can(access, "users.read")) return <AccessDenied />;
  const [users, lookups] = await Promise.all([listUsers(), getLookups()]);
  return (
    <UsersTable
      users={users}
      lookups={lookups}
      canManage={can(access, "users.manage")}
      canDisable={can(access, "users.disable")}
    />
  );
}

export default function UsersPage() {
  return (
    <UsersShell title={t("users.title")} fallback={<ListSkeleton pills={2} tiles={0} />}>
      <UsersContent />
    </UsersShell>
  );
}
