import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * White section card of the redesign (Sales Overview, T-38): used by the dashboard and, from R4, by every
 * restyled page. Display only.
 */
export const CARD = "rounded-[12px] border border-border bg-card";
export const PAD = "p-4 md:p-[18px] xl:p-5";

/** A white section card with a Title Case heading, a short description and an optional action. */
export function Panel({
  title,
  description,
  action,
  marker,
  children,
  className,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  /** Colour square before the title (a product's or city's chart colour). */
  marker?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn(CARD, PAD, "flex min-w-0 flex-col gap-[18px]", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="flex items-center gap-2 text-base leading-snug text-foreground normal-case">
            {marker ? <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: marker }} /> : null}
            {title}
          </h2>
          {description ? <p className="text-[13px] text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** "View sales →" style link for a panel header. */
export function PanelLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="flex shrink-0 items-center gap-1 text-[13.5px] font-semibold text-brand-link underline-offset-4 hover:underline">
      {children}
      <ArrowRight aria-hidden="true" className="size-3.5 stroke-2" />
    </Link>
  );
}
