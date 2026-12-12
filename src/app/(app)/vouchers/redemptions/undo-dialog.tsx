"use client";

import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { reverseRedemption } from "@/server/vouchers/actions";
import { Line, ReasonDialog } from "../vouchers-ui";

/** Branch Manager (own branch) or Super Admin: undo a redemption with a reason, while no sale was registered from it. */
export function UndoRedemptionDialog({ id, code, customer, branch }: { id: string; code: string; customer: string; branch: string }) {
  return (
    <ReasonDialog
      trigger={(o) => <Button size="sm" variant="outline" onClick={o}>{t("vouchers.redemptions.undo")}</Button>}
      title={t("vouchers.redemptions.undoTitle")}
      body={t("vouchers.redemptions.undoBody")}
      summary={
        <>
          <Line label={t("vouchers.col.code")} value={<span className="font-mono">{code}</span>} />
          <Line label={t("vouchers.col.customer")} value={customer} />
          <Line label={t("vouchers.verify.branch")} value={branch} />
        </>
      }
      confirm={t("vouchers.redemptions.undoConfirm")}
      destructive
      act={(reason) => reverseRedemption(id, reason)}
    />
  );
}
