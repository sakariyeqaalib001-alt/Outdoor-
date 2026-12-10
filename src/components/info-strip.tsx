import { Info, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** One-line note in a white strip with an icon tile (Performance Reports, R3; read-only months, R4). */
export function InfoStrip({ icon: Icon = Info, children, className }: { icon?: LucideIcon; children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-center gap-2.5 rounded-[12px] border border-border bg-card px-4 py-3 text-[13.5px] text-muted-foreground", className)}>
      <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="size-4 stroke-[1.9]" />
      </span>
      {children}
    </p>
  );
}
