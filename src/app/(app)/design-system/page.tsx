import type { Metadata } from "next";
import { CalendarRange, Inbox, Plus } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { OverviewKpi } from "@/components/dashboard/overview";
import { BrandLogo } from "@/components/layout/brand-logo";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { PanelsSkeleton } from "@/components/page-skeleton";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { contrastRatio, palette, statusColors, type StatusKey } from "@/lib/brand";
import { formatBusinessDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatUSD } from "@/lib/money";
import { can, getAccess } from "@/server/auth/access";

export const metadata: Metadata = { title: t("nav.designSystem") };

/** Brand kit swatches (display only; values from src/lib/brand.ts). */
const swatches = [
  { name: "green-900", hex: palette.green900, use: "designSystem.use.green900" },
  { name: "green-700", hex: palette.green700, use: "designSystem.use.green700" },
  { name: "green-500", hex: palette.green500, use: "designSystem.use.green500" },
  { name: "green-300", hex: palette.green300, use: "designSystem.use.green300" },
  { name: "orange-500", hex: palette.orange500, use: "designSystem.use.orange500" },
  { name: "orange-300", hex: palette.orange300, use: "designSystem.use.orange300" },
  { name: "orange-700", hex: palette.orange700, use: "designSystem.use.orange700" },
  { name: "blue-500", hex: palette.blue500, use: "designSystem.use.blue500" },
  { name: "purple-500", hex: palette.purple500, use: "designSystem.use.purple500" },
  { name: "pink-500", hex: palette.pink500, use: "designSystem.use.pink500" },
  { name: "gray-900", hex: palette.gray900, use: "designSystem.use.gray900" },
  { name: "gray-700", hex: palette.gray700, use: "designSystem.use.gray700" },
  { name: "gray-200", hex: palette.gray200, use: "designSystem.use.gray200" },
  { name: "gray-100", hex: palette.gray100, use: "designSystem.use.gray100" },
] as const;

function textOn(hex: string) {
  return contrastRatio(palette.white, hex) >= 4.5 ? palette.white : palette.gray900;
}

/** Brand check (settings.manage): the brand kit and the shared building blocks of the redesign (R11), for review. */
async function BrandCheck() {
  const access = await getAccess();
  if (!can(access, "settings.manage")) return <AccessDenied />;
  const sampleDate = new Date("2026-10-19T09:00:00Z"); // fixed sample value; real dates come from the server
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <p className="max-w-3xl text-[13.5px] text-muted-foreground">{t("designSystem.intro")}</p>

      <Panel title={t("designSystem.logo")} description={t("designSystem.logoBody")}>
        <div className="flex flex-wrap items-end gap-6">
          <BrandLogo variant="primary" height={64} />
          <BrandLogo variant="primary" height={40} />
          <BrandLogo variant="mark" height={30} />
        </div>
      </Panel>

      <Panel title={t("designSystem.colors")} description={t("designSystem.colorsBody")}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {swatches.map((s) => (
            <div key={s.name} className="overflow-hidden rounded-[10px] border border-border">
              <div className="flex h-16 items-end p-2 text-xs font-semibold" style={{ backgroundColor: s.hex, color: textOn(s.hex) }}>
                {s.hex}
              </div>
              <div className="p-2 text-xs">
                <div className="font-semibold text-foreground">{s.name}</div>
                <div className="text-muted-foreground">{t(s.use)}</div>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("designSystem.typography")} description={t("designSystem.typographyBody")}>
          <div className="flex flex-col gap-2">
            <p className="text-[30px] leading-tight font-semibold text-foreground">{t("designSystem.sample.pageTitle")}</p>
            <p className="text-lg font-semibold text-foreground">{t("designSystem.sample.sectionTitle")}</p>
            <p className="text-base text-foreground">{t("designSystem.sample.body")}</p>
            <p className="text-sm text-foreground">{t("designSystem.sample.table", { date: formatBusinessDate(sampleDate), amount: formatUSD(1250) })}</p>
            <p className="text-sm text-muted-foreground">{t("designSystem.sample.muted")}</p>
            <p className="text-sm">
              <a href="#" className="text-brand-link underline underline-offset-4">{t("designSystem.sample.link")}</a>
            </p>
          </div>
        </Panel>

        <Panel title={t("designSystem.buttons")} description={t("designSystem.buttonsBody")}>
          <div className="flex flex-wrap gap-3">
            <Button><Plus aria-hidden="true" />{t("sales.newSale")}</Button>
            <Button variant="outline">{t("users.cancel")}</Button>
            <Button variant="secondary">{t("designSystem.sample.secondary")}</Button>
            <Button variant="ghost">{t("designSystem.sample.ghost")}</Button>
            <Button variant="destructive">{t("designSystem.sample.reject")}</Button>
            <Button variant="link">{t("designSystem.sample.viewAll")}</Button>
            <Button size="lg">{t("designSystem.sample.large")}</Button>
            <Button disabled>{t("designSystem.sample.disabled")}</Button>
          </div>
        </Panel>
      </div>

      <div className="grid gap-4 md:gap-[18px] lg:grid-cols-2 xl:gap-5">
        <Panel title={t("designSystem.statuses")} description={t("designSystem.statusesBody")}>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(statusColors) as StatusKey[]).map((status) => (
              <StatusBadge key={status} status={status} />
            ))}
          </div>
        </Panel>

        <Panel title={t("designSystem.cards")} description={t("designSystem.cardsBody")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <OverviewKpi icon={CalendarRange} zero={false} label={t("designSystem.sample.tile")} value="18" note={t("designSystem.sample.tileNote")} />
            <Notice icon={Inbox} body={t("designSystem.sample.empty")} tone="brand" dashed className="py-8" />
          </div>
        </Panel>
      </div>
    </div>
  );
}

export default function DesignSystemPage() {
  return (
    <PageShell title={t("designSystem.title")} fallback={<PanelsSkeleton count={3} />}>
      <BrandCheck />
    </PageShell>
  );
}
