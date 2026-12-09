import { palette } from "@/lib/brand";
import { isTrainingSite } from "@/lib/environment";
import { t } from "@/lib/i18n";

/**
 * "Training site" strip on every page of the training copy (T-24). Brand orange-700 / white passes AA.
 * On wider screens it is exactly 2rem tall and sets --env-banner-h, so the fixed sidebar and the sticky
 * top bar start below it instead of being covered.
 */
export function EnvironmentBanner() {
  if (!isTrainingSite()) return null;
  return (
    <>
      <style>{"@media (min-width: 768px) { :root { --env-banner-h: 2rem; } }"}</style>
      <div
        role="status"
        className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-x-2 px-4 py-1.5 text-center text-sm font-semibold md:h-8 md:flex-nowrap md:py-0"
        style={{ backgroundColor: palette.orange700, color: palette.white }}
      >
        <span>{t("environment.trainingLabel")}</span>
        <span className="font-normal">{t("environment.trainingNote")}</span>
      </div>
    </>
  );
}
