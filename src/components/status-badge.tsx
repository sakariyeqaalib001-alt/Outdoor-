import { Badge } from "@/components/ui/badge";
import { statusColors, type StatusKey } from "@/lib/brand";
import { t } from "@/lib/i18n";

/**
 * Workflow status chip: a brand-colour dot beside the text label — never colour alone. The chip is tinted
 * with the same colour (redesign R2); the text stays dark so it passes WCAG AA on every tint.
 */
export function StatusBadge({ status, label }: { status: StatusKey; label?: string }) {
  const { bg } = statusColors[status];
  return (
    <Badge
      variant="outline"
      className="gap-1.5 px-2 text-foreground"
      style={{ backgroundColor: `color-mix(in srgb, ${bg} 10%, white)`, borderColor: `color-mix(in srgb, ${bg} 35%, white)` }}
    >
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: bg }} />
      {label ?? t(`status.${status}`)}
    </Badge>
  );
}
