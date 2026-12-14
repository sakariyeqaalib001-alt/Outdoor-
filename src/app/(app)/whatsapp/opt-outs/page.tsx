import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { displayPhone } from "@/lib/leads";
import { can, getAccess } from "@/server/auth/access";
import { getOptOuts } from "@/server/whatsapp/queries";
import { AddOptOutDialog, OptOutFilters, RemoveOptOutDialog } from "./opt-out-ui";

export const metadata: Metadata = { title: t("whatsapp.optOuts.title") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/**
 * WhatsApp → Opt-outs (W1, D-60): numbers that must never get a campaign. The Follow-up Team, Marketing Manager and
 * Super Admin add one; Marketing and Super Admin remove one with a reason. Nothing is deleted; an opt-out always wins.
 */
async function Content({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "whatsapp.optouts")) return <AccessDenied />;
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.slice(0, 30) : "";
  const removed = params.removed === "1";
  const rows = await getOptOuts(q, removed);
  const canRemove = can(access, "whatsapp.optouts_remove");
  const active = rows.filter((r) => !r.removed_at).length;

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-3xl text-[13px] text-muted-foreground">{t("whatsapp.optOuts.intro")}</p>
      <OptOutFilters q={q} removed={removed} />
      <Panel
        title={t("whatsapp.optOuts.listTitle")}
        description={t(active === 1 ? "whatsapp.optOuts.countOne" : "whatsapp.optOuts.count", { n: formatCount(active) })}
        action={<AddOptOutDialog />}
      >
        {rows.length === 0 ? (
          <Empty text={t(q ? "whatsapp.optOuts.noMatch" : "whatsapp.optOuts.none")} />
        ) : (
          <Table className="min-w-[760px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("whatsapp.optOuts.phone")}</TableHead>
                <TableHead>{t("whatsapp.optOuts.reason")}</TableHead>
                <TableHead>{t("whatsapp.optOuts.addedBy")}</TableHead>
                <TableHead>{t("whatsapp.optOuts.status")}</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-semibold tabular-nums">{displayPhone(r.phone)}</TableCell>
                  <TableCell className="whitespace-normal">
                    {t(`whatsapp.reasons.${r.reason as "customer_asked"}`)}
                    {r.note ? <span className="block text-xs text-muted-foreground">{r.note}</span> : null}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {r.added_by ?? t("whatsapp.optOuts.system")}
                    <span className="block text-xs text-muted-foreground tabular-nums">{formatBusinessDateTime(new Date(r.added_at))}</span>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {r.removed_at ? (
                      <>
                        <StatusBadge status="reversed" label={t("whatsapp.optOuts.removedBadge")} />
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {t("whatsapp.optOuts.removedLine", { by: r.removed_by ?? "—", at: formatBusinessDateTime(new Date(r.removed_at)) })}
                        </span>
                        <span className="block text-xs text-muted-foreground">{r.removed_reason}</span>
                      </>
                    ) : (
                      <StatusBadge status="rejected" label={t("whatsapp.optOuts.activeBadge")} />
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {canRemove && !r.removed_at ? <RemoveOptOutDialog id={r.id} phone={displayPhone(r.phone)} reason={t(`whatsapp.reasons.${r.reason as "customer_asked"}`)} /> : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function OptOutsPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("whatsapp.optOuts.title")} fallback={<ListSkeleton tiles={0} />}>
      <Content searchParams={searchParams} />
    </PageShell>
  );
}
