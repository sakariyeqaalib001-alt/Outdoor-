import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { PageShell } from "@/components/layout/page-shell";
import { ListSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { can, getAccess } from "@/server/auth/access";
import { getAudienceOptions, listAudiences, previewAudience } from "@/server/whatsapp/audiences";
import { audienceSummary } from "./audience-summary";

export const metadata: Metadata = { title: t("whatsapp.audiences.title") };

/** WHATSAPP → Audiences (W3, D-60): saved audiences with today's count; New Audience. */
async function Content() {
  const access = await getAccess();
  if (!can(access, "whatsapp.audiences")) return <AccessDenied />;
  const [rows, options] = await Promise.all([listAudiences(), getAudienceOptions()]);
  const counts = await Promise.all(rows.map((r) => (r.is_active ? previewAudience(r.audience, r.filters).then((p) => p.eligible).catch(() => null) : Promise.resolve(null))));

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("whatsapp.audiences.intro")}</p>
        <Button asChild className="h-11 md:h-9"><Link href="/whatsapp/audiences/new"><Plus aria-hidden="true" />{t("whatsapp.audiences.new")}</Link></Button>
      </div>
      <Panel title={t("whatsapp.audiences.listTitle")} description={t(rows.length === 1 ? "whatsapp.audiences.countOne" : "whatsapp.audiences.count", { n: formatCount(rows.length) })}>
        {rows.length === 0 ? (
          <Empty text={t("whatsapp.audiences.none")} />
        ) : (
          <Table className="min-w-[760px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("whatsapp.audiences.col.audience")}</TableHead>
                <TableHead>{t("whatsapp.audiences.col.group")}</TableHead>
                <TableHead className="text-right">{t("whatsapp.audiences.col.canMessage")}</TableHead>
                <TableHead>{t("whatsapp.audiences.col.status")}</TableHead>
                <TableHead>{t("whatsapp.audiences.col.updated")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, i) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-normal">
                    <Link href={`/whatsapp/audiences/${r.id}`} className="font-semibold text-foreground underline-offset-4 hover:text-brand-link hover:underline">{r.name}</Link>
                    <span className="block text-xs text-muted-foreground">{audienceSummary(r.audience, r.filters, options)}</span>
                  </TableCell>
                  <TableCell>{t(`whatsapp.templates.audiences.${r.audience}`)}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{counts[i] === null ? "—" : formatCount(counts[i]!)}</TableCell>
                  <TableCell>
                    <StatusBadge status={r.is_active ? "approved" : "reversed"} label={t(r.is_active ? "whatsapp.audiences.on" : "whatsapp.audiences.off")} />
                  </TableCell>
                  <TableCell className="tabular-nums">{formatBusinessDateTime(new Date(r.updated_at))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}

export default function AudiencesPage() {
  return (
    <PageShell title={t("whatsapp.audiences.title")} fallback={<ListSkeleton tiles={0} />}>
      <Content />
    </PageShell>
  );
}
