import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getWhatsAppSettings } from "@/server/whatsapp/queries";
import { SettingsShell } from "../settings-shell";
import { WhatsAppSettings } from "./whatsapp-settings";

export const metadata: Metadata = { title: t("settings.tabWhatsApp") };

/**
 * Settings → WhatsApp (W1, D-60, T-63): the connection to Meta's WhatsApp Cloud API, the sending mode (Off / Test /
 * Live), test numbers, the support contact, a test message and the call log. Super Admin only; the keys are in the
 * server environment and only shown as "set" or "missing".
 */
async function Content() {
  const access = await getAccess();
  if (!can(access, "whatsapp.settings")) return <AccessDenied />;
  const { config, log, keys, sender, webhookUrl } = await getWhatsAppSettings();
  if (!config) return <AccessDenied />;
  return <WhatsAppSettings config={config} log={log} keys={keys} sender={sender} webhookUrl={webhookUrl} />;
}

export default function Page() {
  return (
    <SettingsShell>
      <Content />
    </SettingsShell>
  );
}
