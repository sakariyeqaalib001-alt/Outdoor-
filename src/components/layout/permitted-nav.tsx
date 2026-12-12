import { getAccess } from "@/server/auth/access";
import { SidebarNav } from "./sidebar-nav";

/** Reads the signed-in user's permissions (per request, inside <Suspense>) and renders the filtered menu. */
export async function PermittedNav() {
  const access = await getAccess();
  // Super Admins hold every permission but never hand out vouchers (they do not sell, D-37): no My Vouchers entry.
  const superAdmin = access.roles.includes("super_admin");
  const permissions = Object.keys(access.permissions).filter((p) => !(superAdmin && p === "vouchers.distribute"));
  return <SidebarNav permissions={permissions} />;
}
