import type { Metadata } from "next";
import { AccessDenied } from "@/components/access-denied";
import { Empty, formatCount } from "@/components/dashboard/parts";
import { Panel } from "@/components/panel";
import { isRuleCode, RULE_CODES } from "@/lib/audit";
import { t } from "@/lib/i18n";
import { listEvents } from "@/server/audit/queries";
import { can, getAccess } from "@/server/auth/access";
import { AuditFilter } from "../audit-filters";
import { AuditShell } from "../audit-shell";
import { EventCard, ruleName } from "../audit-ui";

export const metadata: Metadata = { title: t("audit.tabEvents") };

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Every rule hit, newest first (FR-AUD-03). Events are never edited or deleted. Redesign R8: rule filter as a pill. */
async function Events({ searchParams }: { searchParams: Search }) {
  const access = await getAccess();
  if (!can(access, "audit.read")) return <AccessDenied />;
  const params = await searchParams;
  const rule = typeof params.rule === "string" && isRuleCode(params.rule) ? params.rule : undefined;
  const events = await listEvents(rule);
  const options = [{ value: "", label: t("audit.filterAll") }, ...RULE_CODES.map((c) => ({ value: c, label: ruleName(c) }))];
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-4xl text-sm text-muted-foreground">{t("audit.eventsIntro")}</p>
      <AuditFilter path="/audit/events" name="rule" label={t("audit.rule")} value={rule ?? ""} blank="" options={options} />
      <Panel title={t("audit.eventsTitle")} description={t(events.length === 1 ? "audit.eventsOne" : "audit.eventsListCount", { n: formatCount(events.length) })}>
        {events.length === 0 ? (
          <Empty text={t("audit.noEvents")} />
        ) : (
          <div className="grid gap-3">{events.map((e) => <EventCard key={e.id} event={e} />)}</div>
        )}
      </Panel>
    </div>
  );
}

export default function EventsPage({ searchParams }: { searchParams: Search }) {
  return (
    <AuditShell>
      <Events searchParams={searchParams} />
    </AuditShell>
  );
}
