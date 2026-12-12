import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { FormSkeleton } from "@/components/page-skeleton";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getPrintSettings } from "@/server/vouchers/print-queries";
import { PrintSettingsForm } from "./settings-form";

export const metadata: Metadata = { title: t("vouchers.print.settings.title") };

async function Settings() {
  const access = await getAccess();
  if (!can(access, "vouchers.print")) return <AccessDenied />;
  const settings = await getPrintSettings();
  if (!settings) return <AccessDenied />;
  return <PrintSettingsForm settings={settings} />;
}

export default function PrintSettingsPage() {
  return (
    <PageShell title={t("vouchers.print.settings.title")} fallback={<FormSkeleton />}>
      <Settings />
    </PageShell>
  );
}
