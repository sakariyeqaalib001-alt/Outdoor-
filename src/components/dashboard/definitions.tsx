"use client";

import { useId, useState } from "react";
import { ChevronDown, Info } from "lucide-react";
import { cn } from "@/lib/utils";

/** The context line (who, which period, when) with "How these figures are counted" opening the definitions below. */
export function Definitions({ children, title, items }: { children: React.ReactNode; title: string; items: string[] }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-col gap-3 text-[12.5px] text-muted-foreground">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        {children}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-[5px] rounded font-semibold text-brand-link hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <Info className="size-3.5 stroke-2" aria-hidden="true" />
          {title}
          <ChevronDown className={cn("size-[13px] stroke-2 transition-transform", open && "rotate-180")} aria-hidden="true" />
        </button>
      </div>
      <ul
        id={id}
        hidden={!open}
        className="max-w-[920px] list-disc flex-col gap-1.5 rounded-[10px] border border-border bg-card py-3.5 pr-[18px] pl-9 text-[13px] leading-normal [&:not([hidden])]:flex"
      >
        {items.map((d) => (
          <li key={d}>{d}</li>
        ))}
      </ul>
    </div>
  );
}
