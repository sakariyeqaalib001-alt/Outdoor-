import type { Metadata } from "next";
import { t } from "@/lib/i18n";
import { getLostReasons } from "@/server/leads/queries";
import { listSettings } from "@/server/settings/queries";
import { GeneralSettings } from "../general-settings";
import { SettingsShell } from "../settings-shell";
import { LostReasons } from "./lost-reasons";

export const metadata: Metadata = { title: t("settings.tabLeads") };

/** Settings → Leads (D-59): follow-up limits, "No activity" and the conversion window, and the Lost reasons. */
async function Content() {
  const [rows, reasons] = await Promise.all([listSettings(), getLostReasons()]);
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <GeneralSettings values={Object.fromEntries(rows.map((r) => [r.key, r.value]))} groups={["leads"]} />
      <LostReasons reasons={reasons} />
    </div>
  );
}

export default function Page() {
  return (
    <SettingsShell>
      <Content />
    </SettingsShell>
  );
}
