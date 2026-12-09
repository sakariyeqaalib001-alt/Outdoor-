import { ShieldOff } from "lucide-react";
import { Notice } from "@/components/notice";
import { t } from "@/lib/i18n";

/** Shown when the signed-in role lacks the page's permission. The database denies the data anyway (RLS). */
export function AccessDenied() {
  return <Notice icon={ShieldOff} title={t("access.deniedTitle")} body={t("access.deniedBody")} />;
}
