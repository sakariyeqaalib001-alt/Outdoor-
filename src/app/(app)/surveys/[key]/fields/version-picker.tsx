"use client";

import { usePathname, useRouter } from "next/navigation";
import { PillSelect } from "@/components/pill-select";
import { t } from "@/lib/i18n";

/** Choose which form version's field list to show — a filter pill (redesign R9); same address as before (?v=). */
export function VersionPicker({ value, options }: { value: string; options: { value: string; label: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  return (
    <PillSelect key={value} id="form-version" pillClassName="max-w-full shrink" label={t("surveys.fields.version")} display={options.find((o) => o.value === value)?.label ?? ""}
      blank={options[0]?.value ?? ""} value={value} onChange={(e) => router.push(`${path}?v=${encodeURIComponent(e.target.value)}`)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </PillSelect>
  );
}
