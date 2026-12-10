import type { Metadata } from "next";
import { Ban } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { getSwitchFormData, listSwitches } from "@/server/approvals/queries";
import { can, getAccess } from "@/server/auth/access";
import { SwitchForm } from "./switch-form";

export const metadata: Metadata = { title: t("nav.switches") };

const BADGE = { pending_approval: "pending", approved: "approved", rejected: "rejected" } as const;

async function Switches() {
  const access = await getAccess();
  if (!can(access, "switches.create")) return <AccessDenied />;
  const canCreate = !access.roles.includes("super_admin"); // D-38
  const [data, switches] = await Promise.all([getSwitchFormData(can(access, "sales.override_city")), listSwitches()]);
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("switches.intro")}</p>
      <div className="grid items-start gap-4 md:gap-[18px] xl:grid-cols-2 xl:gap-5">
        {canCreate ? <SwitchForm data={data} /> : <Notice icon={Ban} body={t("sales.errors.superAdmin")} />}
        <Panel
          title={t("switches.mine")}
          description={t(switches.length === 1 ? "switches.countOne" : "switches.count", { n: formatCount(switches.length) })}
        >
          {switches.length === 0 ? (
            <Empty text={t("switches.none")} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("switches.when")}</TableHead>
                  <TableHead>{t("switches.customer")}</TableHead>
                  <TableHead>{t("switches.change")}</TableHead>
                  <TableHead>{t("switches.status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {switches.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatBusinessDateTime(new Date(s.submitted_at))}</TableCell>
                    <TableCell className="font-semibold">{s.customer_name}</TableCell>
                    <TableCell>{s.change}</TableCell>
                    <TableCell><StatusBadge status={BADGE[s.status]} label={t(`switches.statuses.${s.status}`)} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Panel>
      </div>
    </div>
  );
}

export default function SwitchesPage() {
  return (
    <PageShell title={t("switches.title")} fallback={<PanelsSkeleton columns />}>
      <Switches />
    </PageShell>
  );
}
