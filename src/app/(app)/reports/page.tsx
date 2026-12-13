import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Boxes,
  CalendarDays,
  ClipboardList,
  Download,
  FileText,
  Gift,
  History,
  type LucideIcon,
  Magnet,
  PhoneCall,
  ReceiptText,
  ShieldAlert,
  Ticket,
  UserCheck,
  UsersRound,
  Wallet,
} from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { ListSkeleton } from "@/components/page-skeleton";
import { PageShell } from "@/components/layout/page-shell";
import { CARD, PAD } from "@/components/panel";
import { t, type MessageKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { getCatalogue } from "@/server/reports/data";

export const metadata: Metadata = { title: t("nav.reports") };

/** An icon for each report card (display only). */
const ICON: Record<string, LucideIcon> = {
  sales: BarChart3,
  classification: UsersRound,
  agents: UserCheck,
  free_month: Gift,
  refunds: ReceiptText,
  follow_up: PhoneCall,
  stock: Boxes,
  audit: ShieldAlert,
  export_log: History,
  payroll: Wallet,
  payslip: FileText,
  leave: CalendarDays,
  surveys: ClipboardList,
  vouchers: Ticket,
  leads: Magnet,
  survey_submissions: ClipboardList,
  survey_leads: ClipboardList,
};

/** Report catalogue (BRD §9.2): only the reports the signed-in user may open. Redesign R8: one white card per report. */
async function Catalogue() {
  const catalogue = await getCatalogue();
  if (catalogue.length === 0) return <AccessDenied />;
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("reports.intro")}</p>
      <div className="grid gap-4 sm:grid-cols-2 md:gap-[18px] xl:grid-cols-3 xl:gap-5">
        {catalogue.map((c) => {
          const Icon = ICON[c.report] ?? FileText;
          return (
            <Link
              key={c.report}
              href={`/reports/${c.report}`}
              className={cn(
                CARD,
                PAD,
                "group/report flex flex-col gap-3 transition-colors hover:border-brand-highlight/55 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
              )}
            >
              <div className="flex items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-primary">
                  <Icon className="size-[18px] stroke-[1.9]" />
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-base leading-snug font-semibold text-foreground">{t(`reports.names.${c.report}` as MessageKey)}</span>
                  <span className="text-[13px] text-muted-foreground">{t(`reports.about.${c.report}` as MessageKey)}</span>
                </div>
              </div>
              <div className="mt-auto flex items-center justify-between gap-3 border-t border-border/60 pt-3 text-[13px]">
                {c.can_export ? (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Download className="size-3.5" aria-hidden="true" />
                    {t("reports.exportable")}
                  </span>
                ) : (
                  <span />
                )}
                <span className="flex items-center gap-1 font-semibold text-brand-link">
                  {t("reports.open")}
                  <ArrowRight className="size-3.5 stroke-2 transition-transform group-hover/report:translate-x-0.5" aria-hidden="true" />
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

export default function ReportsPage() {
  return (
    <PageShell title={t("reports.title")} fallback={<ListSkeleton pills={0} tiles={8} />}>
      <Catalogue />
    </PageShell>
  );
}
