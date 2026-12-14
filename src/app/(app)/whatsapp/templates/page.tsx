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
import { AUDIENCES, TEMPLATE_STATUSES } from "@/lib/whatsapp-templates";
import { can, getAccess } from "@/server/auth/access";
import { refreshWaitingTemplates } from "@/server/whatsapp/template-actions";
import { listTemplates } from "@/server/whatsapp/templates";
import { TemplateFilters } from "./template-filters";
import { TEMPLATE_BADGE } from "./template-labels";

export const metadata: Metadata = { title: t("whatsapp.templates.title") };

type Search = Promise<Record<string, string | string[] | undefined>>;
const pick = <T extends string>(v: unknown, list: readonly T[]) => (typeof v === "string" && (list as readonly string[]).includes(v) ? v : "");

/** WHATSAPP → Templates (W2, D-60): every template with its group, type and Meta status; New Template. */
async function Content({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "whatsapp.templates")) return <AccessDenied />;
  const params = await searchParams;
  const audience = pick(params.audience, AUDIENCES);
  const status = pick(params.status, TEMPLATE_STATUSES);
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 60) : "";
  await refreshWaitingTemplates();
  const rows = await listTemplates({ audience, status, q });

  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("whatsapp.templates.intro")}</p>
        <Button asChild className="h-11 md:h-9"><Link href="/whatsapp/templates/new"><Plus aria-hidden="true" />{t("whatsapp.templates.new")}</Link></Button>
      </div>
      <TemplateFilters audience={audience} status={status} q={q} />
      <Panel title={t("whatsapp.templates.listTitle")} description={t(rows.length === 1 ? "whatsapp.templates.countOne" : "whatsapp.templates.count", { n: formatCount(rows.length) })}>
        {rows.length === 0 ? (
          <Empty text={t(audience || status || q ? "whatsapp.templates.noMatch" : "whatsapp.templates.none")} />
        ) : (
          <Table className="min-w-[820px]">
            <TableHeader>
              <TableRow>
                <TableHead>{t("whatsapp.templates.col.template")}</TableHead>
                <TableHead>{t("whatsapp.templates.col.group")}</TableHead>
                <TableHead>{t("whatsapp.templates.col.type")}</TableHead>
                <TableHead>{t("whatsapp.templates.col.status")}</TableHead>
                <TableHead>{t("whatsapp.templates.col.inUse")}</TableHead>
                <TableHead>{t("whatsapp.templates.col.updated")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-normal">
                    <Link href={`/whatsapp/templates/${r.id}`} className="font-semibold text-foreground underline-offset-4 hover:text-brand-link hover:underline">{r.name}</Link>
                    <span className="block text-xs text-muted-foreground">
                      {[r.version > 1 ? t("whatsapp.templates.versionShort", { n: r.version }) : null, t(`whatsapp.templates.languages.${r.language}`)].filter(Boolean).join(" · ")}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {t(`whatsapp.templates.audiences.${r.audience}`)}
                    {r.survey ?? r.city ? <span className="block text-xs text-muted-foreground">{r.survey ?? r.city}</span> : null}
                  </TableCell>
                  <TableCell>{t(`whatsapp.templates.categories.${r.category}`)}</TableCell>
                  <TableCell><StatusBadge status={TEMPLATE_BADGE[r.status]} label={t(`whatsapp.templates.statuses.${r.status}`)} /></TableCell>
                  <TableCell>{r.status === "approved" ? t(r.is_active ? "whatsapp.templates.on" : "whatsapp.templates.off") : "—"}</TableCell>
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

export default function TemplatesPage({ searchParams }: { searchParams: Search }) {
  return (
    <PageShell title={t("whatsapp.templates.title")} fallback={<ListSkeleton tiles={0} />}>
      <Content searchParams={searchParams} />
    </PageShell>
  );
}
