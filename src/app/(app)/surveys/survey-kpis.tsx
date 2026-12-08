import { BadgeCheck, Cable, CircleAlert, Network, Radio, Router, Smartphone, Wifi, type LucideIcon } from "lucide-react";
import { KpiCard } from "@/components/dashboard/parts";
import { t } from "@/lib/i18n";
import { ISPS, SERVICES, type Kpi, type SurveyKpis } from "@/lib/kobo-kpis";
import { n, pct } from "./survey-parts";

/**
 * The KPI sections (D-53): ISP market share, SOGASHO customer status, SOGASHO service. Used on the Overview (all
 * surveys added together, `surveys` = how many surveys there are) and on each survey's dashboard (`surveys` = 1).
 * A card a survey does not ask shows "N/A", never 0.
 */

const ISP_ICONS: Record<(typeof ISPS)[number], LucideIcon> = { sogasho: Wifi, telesom: Wifi, bluekom: Wifi, soltelco: Wifi, mobile: Smartphone };
const SERVICE_ICONS: Record<(typeof SERVICES)[number], LucideIcon> = { ftta: Radio, fttb: Cable, ftth: Network, router: Router };

function Card({ icon, label, card, ofKey, surveys }: { icon: LucideIcon; label: string; card: Kpi; ofKey: "ofAnswers" | "ofSogasho"; surveys: number }) {
  if (!card) {
    return <KpiCard icon={icon} basis={null} size="md" label={label} value={t("surveys.kpi.na")} note={t(surveys > 1 ? "surveys.kpi.naAll" : "surveys.kpi.naSurvey")} />;
  }
  const note = (
    <>
      <span className="block">{t(`surveys.kpi.${ofKey}`, { pct: pct(card.n, card.of), of: n(card.of) })}</span>
      {surveys > 1 && card.surveys < surveys ? <span className="block">{t("surveys.kpi.some", { k: card.surveys, all: surveys })}</span> : null}
    </>
  );
  return <KpiCard icon={icon} basis={null} size="md" label={label} value={n(card.n)} note={note} />;
}

function Heading({ title, body }: { title: string; body: string }) {
  return (
    <div className="grid gap-0.5">
      <h3 className="text-base text-foreground">{title}</h3>
      <p className="text-xs text-muted-foreground">{body}</p>
    </div>
  );
}

export function SurveyKpiSections({ kpis, surveys }: { kpis: SurveyKpis; surveys: number }) {
  const base = Object.values(kpis.isp).find((c) => c)?.of ?? 0;
  return (
    <div className="grid gap-4">
      <section className="grid gap-2" aria-label={t("surveys.kpi.market")}>
        <Heading title={t("surveys.kpi.market")} body={t("surveys.kpi.marketBody", { base: n(base), submissions: n(kpis.submissions) })} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {ISPS.map((k) => (
            <Card key={k} icon={ISP_ICONS[k]} label={t(`surveys.kpi.isp.${k}`)} card={kpis.isp[k]} ofKey="ofAnswers" surveys={surveys} />
          ))}
        </div>
      </section>
      <div className="grid gap-4 lg:grid-cols-3">
        <section className="grid content-start gap-2" aria-label={t("surveys.kpi.status")}>
          <Heading title={t("surveys.kpi.status")} body={t("surveys.kpi.statusBody")} />
          <div className="grid grid-cols-2 gap-3">
            <Card icon={BadgeCheck} label={t("surveys.kpi.active")} card={kpis.status.active} ofKey="ofSogasho" surveys={surveys} />
            <Card icon={CircleAlert} label={t("surveys.kpi.expired")} card={kpis.status.expired} ofKey="ofSogasho" surveys={surveys} />
          </div>
        </section>
        <section className="grid content-start gap-2 lg:col-span-2" aria-label={t("surveys.kpi.service")}>
          <Heading title={t("surveys.kpi.service")} body={t("surveys.kpi.serviceBody")} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SERVICES.map((k) => (
              <Card key={k} icon={SERVICE_ICONS[k]} label={t(`surveys.kpi.services.${k}`)} card={kpis.service[k]} ofKey="ofSogasho" surveys={surveys} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
