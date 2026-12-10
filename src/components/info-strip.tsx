import { Info, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * One-line note in a white strip with an icon tile (Performance Reports, R3; read-only months, R4). tone "warning"
 * gives it the brand warning border and tile, for things to fix before going on (missing profiles, R10).
 */
export function InfoStrip({
  icon: Icon = Info,
  tone = "info",
  children,
  className,
}: {
  icon?: LucideIcon;
  tone?: "info" | "warning";
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "flex items-center gap-2.5 rounded-[12px] border bg-card px-4 py-3 text-[13.5px]",
        tone === "warning" ? "border-brand-warning text-foreground" : "border-border text-muted-foreground",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg", tone === "warning" ? "bg-brand-warning/20 text-foreground" : "bg-primary/10 text-primary")}
      >
        <Icon className="size-4 stroke-[1.9]" />
      </span>
      {children}
    </p>
  );
}
