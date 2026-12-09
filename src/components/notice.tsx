import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A centred notice in a white card: icon tile, title and one line of explanation (redesign R2).
 * Used for "no access", "could not load" and empty states.
 */
export function Notice({
  icon: Icon,
  title,
  body,
  tone = "neutral",
  dashed = false,
  className,
}: {
  icon: LucideIcon;
  title?: string;
  body?: string;
  tone?: "neutral" | "brand" | "accent";
  dashed?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-[12px] border bg-card px-6 text-center",
        dashed ? "border-dashed py-10" : "py-14 shadow-[0_1px_2px_rgb(41_48_51/0.04)]",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-[42px] items-center justify-center rounded-[10px]",
          tone === "brand" ? "bg-primary/10 text-primary" : tone === "accent" ? "bg-brand-accent/10 text-brand-accent" : "bg-muted text-muted-foreground"
        )}
      >
        <Icon className="size-5 stroke-[1.8]" />
      </span>
      {title ? <h2 className="text-base text-foreground normal-case">{title}</h2> : null}
      {body ? <p className="max-w-[380px] text-[13.5px] text-muted-foreground">{body}</p> : null}
    </div>
  );
}
