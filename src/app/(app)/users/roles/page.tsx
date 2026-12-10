import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getMatrix } from "@/server/users/queries";
import { UsersShell } from "../users-shell";
import { RoleMatrix } from "./role-matrix";

export const metadata: Metadata = { title: t("users.tabRoles") };

async function MatrixContent() {
  const access = await getAccess();
  if (!can(access, ["users.read", "roles.manage"])) return <AccessDenied />;
  const data = await getMatrix();
  return <RoleMatrix data={data} canEdit={can(access, "roles.manage")} />;
}

export default function RolesPage() {
  return (
    <UsersShell title={t("users.rolesTitle")}>
      <MatrixContent />
    </UsersShell>
  );
}
