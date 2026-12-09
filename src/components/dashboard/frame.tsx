import { Suspense } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { AppHeader } from "@/components/layout/app-header";
import { Notice } from "@/components/notice";
import { formatBusinessDateTime, formatDateOnly, formatMonthLabel } from "@/lib/dates";
import { filterQuery, monthKey, parseFilters, PERIOD_LABEL, type Context, type Filters } from "@/lib/dashboard";
import { t } from "@/lib/i18n";
import { can, getAccess, type Access } from "@/server/auth/access";
import { cleanFilters, getContext, getFilterOptions, type FilterOptions } from "@/server/dashboard/queries";
import { Definitions } from "./definitions";
import { DashboardTabs } from "./parts";
import { FilterBar } from "./filter-bar";
import { DashboardSkeleton } from "./skeleton";

export type Search = Promise<Record<string, string | string[] | undefined>>;
export type Loaded = { access: Access; filters: Filters; ctx: Context; options: FilterOptions; query: string };

/**
 * Loads what every dashboard view needs: access, filters (checked against the user's own lists), the period
 * and settings. Returns null when the user may not see the view.
 */
export async function loadDashboard(searchParams: Search, permission: string | string[] = "dashboard.read"): Promise<Loaded | null> {
  const access = await getAccess();
  if (!can(access, permission)) return null;
  const options = await getFilterOptions(can(access, "dashboard.read"));
  const filters = cleanFilters(parseFilters(await searchParams), options);
  const ctx = await getContext(filters);
  return { access, filters, ctx, options, query: filterQuery(filters) };
}

function periodText(ctx: Context, filters: Filters): string {
  if (ctx.basis === "month" && ctx.from_month && ctx.to_month) {
    const from = formatMonthLabel(monthKey(ctx.from_month));
    const to = formatMonthLabel(monthKey(ctx.to_month));
    return from === to ? from : `${from} – ${to}`;
  }
  const from = formatDateOnly(ctx.from_date);
  const to = formatDateOnly(ctx.to_date);
  return `${t(PERIOD_LABEL[filters.period])}: ${from === to ? from : `${from} – ${to}`}`;
}

/** One "Eligible" chip for the whole page (Sales Overview), with the definition on hover. */
function EligibleChip() {
  return (
    <span
      title={t("dashboard.definition.eligible")}
      className="inline-flex h-[22px] cursor-help items-center gap-1.5 rounded-md border border-brand-highlight/30 bg-brand-highlight/10 pr-2 pl-1.5 font-semibold text-brand-link"
    >
      <Check aria-hidden="true" className="size-[13px] stroke-[2.2]" />
      {t("dashboard.basis.eligible")}
    </span>
  );
}

/**
 * Page shell of every dashboard view (Sales Overview spacing, redesign R3): top bar, the title under it on phones,
 * and the loading state while the figures load.
 */
export function DashboardShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <AppHeader title={title} titleInPageOnMobile />
      <div className="flex flex-1 flex-col gap-4 px-4 pt-4 pb-7 md:px-6 md:pt-[18px] md:pb-8 xl:px-8 xl:pt-5 xl:pb-10">
        <h1 className="text-xl text-foreground normal-case md:hidden">{title}</h1>
        <Suspense fallback={<DashboardSkeleton />}>{children}</Suspense>
      </div>
    </>
  );
}

/** Tabs, filters and the "what am I looking at" line shared by every dashboard view. */
export function DashboardFrame({
  view,
  loaded,
  description,
  children,
  hideAgentFilter,
  eligibleChip,
}: {
  view: string;
  loaded: Loaded;
  description: string;
  children: React.ReactNode;
  hideAgentFilter?: boolean;
  /** Show one Eligible chip in the context line instead of a tag on every card (Sales Overview). */
  eligibleChip?: boolean;
}) {
  const { filters, ctx, options, query } = loaded;
  const scopeKey = ctx.scope === "all" ? "all" : ctx.scope === "team" ? "team" : ctx.scope === "own" ? "own" : "none";
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <DashboardTabs active={view} query={query} salesViews={can(loaded.access, "dashboard.read")} />
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">{description}</p>
        <FilterBar
          path={view}
          filters={filters}
          cities={options.cities}
          branches={options.branches}
          products={options.products}
          agents={options.agents}
          showAgents={!hideAgentFilter && ctx.scope !== "own" && options.agents.length > 0}
          today={ctx.today}
        />
        <Definitions
          title={t("dashboard.definition.title")}
          items={[
            t("dashboard.definition.eligibleLong", { day: ctx.cutoff_day }),
            t("dashboard.definition.submitted"),
            t("dashboard.definition.revenue"),
            t("dashboard.definition.periods"),
            t("dashboard.definition.target", { units: ctx.target_units }),
            t("dashboard.definition.branch"),
          ]}
        >
          <span className="flex flex-wrap items-center gap-1.5">
            <span>{t(`dashboard.scope.${scopeKey}`)}</span>
            <span aria-hidden="true">·</span>
            <span>{periodText(ctx, filters)}</span>
            <span aria-hidden="true">·</span>
            <span>{t("dashboard.updated", { time: formatBusinessDateTime(new Date(ctx.generated_at)) })}</span>
          </span>
          {eligibleChip ? <EligibleChip /> : null}
        </Definitions>
      </div>
      {children}
    </div>
  );
}

export function DashboardDenied() {
  return <AccessDenied />;
}

/** Shown when the figures could not be loaded (the message is safe: database codes only). */
export function DashboardError() {
  return <Notice icon={AlertTriangle} title={t("dashboard.errorTitle")} body={t("dashboard.errorBody")} tone="accent" />;
}
