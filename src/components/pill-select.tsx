"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** Look of a filter pill (dashboard filters, R3; sales month filters, R4). */
export const PILL =
  "relative flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border pr-2.5 pl-3 text-[13.5px] whitespace-nowrap transition-colors hover:border-input focus-within:border-brand-highlight focus-within:ring-3 focus-within:ring-brand-highlight/18";

/**
 * One filter as a compact "Label  Value ⌄" button. The real <select> sits invisibly on top, so it keeps the
 * same name, value and change handling as before (and the phone's own picker opens). On computers its list is
 * styled like the app's menus through `.pill-select` in globals.css. `blank` is the value that means "not
 * filtered": any other value tints the pill. `pillClassName` styles the pill itself (e.g. let a long value shorten
 * on phones, R9).
 */
export function PillSelect({
  id,
  label,
  display,
  blank,
  onChange,
  children,
  pillClassName,
  ...props
}: React.ComponentProps<"select"> & { id: string; label: string; display: string; blank: string; pillClassName?: string }) {
  const [text, setText] = useState(display);
  const [changed, setChanged] = useState(String(props.value ?? props.defaultValue ?? "") !== blank);
  return (
    <div className={cn(PILL, changed ? "border-brand-highlight/55 bg-brand-highlight/6" : "border-border bg-card", pillClassName)}>
      <label htmlFor={id} className="text-muted-foreground">{label}</label>
      <span aria-hidden="true" className={cn("min-w-0 truncate font-semibold", changed ? "text-brand-link" : "text-foreground")}>{text}</span>
      <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 stroke-2 text-muted-foreground" />
      <select
        id={id}
        {...props}
        onChange={(e) => {
          setText(e.target.selectedOptions[0]?.text ?? "");
          setChanged(e.target.value !== blank);
          onChange?.(e);
        }}
        className="pill-select absolute inset-0 size-full cursor-pointer appearance-none text-base opacity-0"
      >
        {children}
      </select>
    </div>
  );
}
