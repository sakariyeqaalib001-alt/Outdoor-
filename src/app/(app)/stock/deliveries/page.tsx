import type { Metadata } from "next";
import { PackagePlus, Send } from "lucide-react";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { linesText } from "@/lib/stock";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { can, getAccess } from "@/server/auth/access";
import { getSessionId } from "@/server/auth/session";
import { acceptTransfer, cancelTransfer, receiveStock, sendStock } from "@/server/stock/actions";
import { getStockContext, listTransfers } from "@/server/stock/queries";
import { StockShell } from "../stock-shell";
import { ActionButton, ActionDialog, QuantityFields, TransferStatus } from "../stock-ui";

export const metadata: Metadata = { title: t("stock.tabDeliveries") };

function NoteField() {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="note">{t("stock.note")}</Label>
      <Input id="note" name="note" maxLength={500} placeholder={t("stock.noteHint")} className="h-11 md:h-9" />
    </div>
  );
}

/** Issue & receive (redesign R7): the two actions in the box header, then every issue to a Supervisor. */
async function Deliveries() {
  const supabase = await createSupabaseServerClient();
  const [{ items, locations, supervisors }, transfers, access, ids] = await Promise.all([
    getStockContext(),
    listTransfers(),
    getAccess(),
    supabase ? getSessionId(supabase) : null,
  ]);
  const canReceive = can(access, "stock.receive");
  const canSend = can(access, "stock.transfer");
  const isSuperAdmin = access.roles.includes("super_admin");
  const itemName = Object.fromEntries(items.map((i) => [i.id, i.display_name]));
  const locationById = Object.fromEntries(locations.map((l) => [l.id, l]));

  const actions =
    canReceive || canSend ? (
      <div className="flex flex-wrap gap-2">
        {canReceive ? (
          <ActionDialog
            title="stock.receiveTitle"
            description="stock.receiveIntro"
            action={receiveStock}
            trigger={<Button className="h-11 md:h-9"><PackagePlus aria-hidden="true" />{t("stock.receive")}</Button>}
          >
            <QuantityFields items={items} />
            <NoteField />
          </ActionDialog>
        ) : null}
        {canSend ? (
          <ActionDialog
            title="stock.sendTitle"
            description="stock.sendIntro"
            action={sendStock}
            trigger={<Button className="h-11 md:h-9"><Send aria-hidden="true" />{t("stock.send")}</Button>}
          >
            <div className="space-y-1.5">
              <Label htmlFor="teamId">{t("stock.supervisor")}</Label>
              <NativeSelect id="teamId" name="teamId" required>
                {supervisors.map((tm) => (
                  <option key={tm.id} value={tm.id}>{tm.name}</option>
                ))}
              </NativeSelect>
              {supervisors.length === 0 ? <p className="text-xs text-muted-foreground">{t("stock.noSupervisor")}</p> : null}
            </div>
            <QuantityFields items={items} />
            <NoteField />
          </ActionDialog>
        ) : null}
      </div>
    ) : undefined;

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Panel
        title={t("stock.deliveriesTitle")}
        description={t(transfers.length === 1 ? "stock.issuesOne" : "stock.issuesCount", { n: formatCount(transfers.length) })}
        action={actions}
      >
        {transfers.length === 0 ? (
          <Empty text={t("stock.noDeliveries")} />
        ) : (
          <Table className="min-w-[860px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("stock.sentAt")}</TableHead>
                <TableHead>{t("stock.supervisor")}</TableHead>
                <TableHead>{t("stock.items")}</TableHead>
                <TableHead>{t("stock.status")}</TableHead>
                <TableHead>{t("stock.note")}</TableHead>
                <TableHead className="w-40"><span className="sr-only">{t("stock.accept")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transfers.map((tr) => {
                const mayAccept = tr.status === "sent" && (isSuperAdmin || (ids && locationById[tr.to_location_id]?.leader_id === ids.userId));
                return (
                  <TableRow key={tr.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatBusinessDateTime(new Date(tr.sent_at))}</TableCell>
                    <TableCell className="font-semibold">{locationById[tr.to_location_id]?.label}</TableCell>
                    <TableCell>{linesText(tr.lines, itemName)}</TableCell>
                    <TableCell><TransferStatus status={tr.status} /></TableCell>
                    <TableCell className="max-w-48 truncate text-muted-foreground">{tr.note}</TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        {mayAccept ? <ActionButton label="stock.accept" run={acceptTransfer.bind(null, tr.id)} /> : null}
                        {canSend && tr.status === "sent" ? (
                          <ActionButton label="stock.cancel" title="stock.cancelTitle" variant="outline" ask="stock.cancelReason" run={cancelTransfer.bind(null, tr.id)} />
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function DeliveriesPage() {
  return (
    <StockShell>
      <Deliveries />
    </StockShell>
  );
}
