import type { Metadata } from "next";
import { t } from "@/lib/i18n";
import { listLists } from "@/server/settings/queries";
import { SettingsShell } from "../settings-shell";
import { ListsView } from "./lists-view";
import { VoucherOffers } from "./voucher-offers";
import { listVoucherTypes } from "@/server/vouchers/queries";

export const metadata: Metadata = { title: t("settings.tabLists") };

async function Content() {
  const [{ customerTypes, stockItems }, offers] = await Promise.all([listLists(), listVoucherTypes()]);
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <ListsView customerTypes={customerTypes} stockItems={stockItems} />
      <VoucherOffers offers={offers} />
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
