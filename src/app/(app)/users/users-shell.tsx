import type { ReactNode } from "react";
import { PageShell } from "@/components/layout/page-shell";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { UsersTabs } from "./users-tabs";

/**
 * Header and tabs (Users, Teams, Roles & permissions) shared by the user pages, in the shared page frame (redesign
 * R11): the tabs show above the loading placeholder. Each page checks access itself; the database checks every change.
 */
export function UsersShell({ title, fallback, children }: { title: string; fallback?: ReactNode; children: ReactNode }) {
  return (
    <PageShell title={title} fallback={fallback ?? <PanelsSkeleton count={1} />} before={<UsersTabs />}>
      {children}
    </PageShell>
  );
}
