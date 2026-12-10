import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { BrandLogo } from "./brand-logo";

/**
 * The sign-in steps and the not-found / error screens (redesign R12): the brand pattern strip and one white card on
 * the page background, with the logo on white (brand rule). Display only.
 */
export function CenteredCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-muted/50">
      <div aria-hidden="true" className="h-1.5 w-full bg-[url('/brand/pattern/so-triangle-pattern.jpg')] bg-cover bg-center" />
      <main className="flex flex-1 items-center justify-center px-4 py-8">
        <div className="w-full max-w-[400px] rounded-[12px] border border-border bg-card p-6 shadow-[0_1px_2px_rgb(41_48_51/0.04)] sm:p-8">
          <div className="mb-6 flex justify-center">
            <BrandLogo variant="primary" height={56} priority />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

/** A card's heading: an optional icon tile, the Title Case title and one line under it. */
export function CardHeading({
  icon: Icon,
  tone = "brand",
  title,
  intro,
}: {
  icon?: LucideIcon;
  tone?: "brand" | "accent";
  title: string;
  intro?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col items-center gap-1.5 text-center">
      {Icon ? (
        <span
          aria-hidden="true"
          className={cn(
            "mb-1 flex size-[42px] items-center justify-center rounded-[10px]",
            tone === "accent" ? "bg-brand-accent/10 text-brand-accent" : "bg-primary/10 text-primary"
          )}
        >
          <Icon className="size-5 stroke-[1.8]" />
        </span>
      ) : null}
      <h1 className="text-[22px] leading-tight text-foreground normal-case">{title}</h1>
      {intro ? <div className="text-[13.5px] text-muted-foreground">{intro}</div> : null}
    </div>
  );
}
