"use client";

import { usePathname, useRouter } from "next/navigation";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { t } from "@/lib/i18n";

/** Choose which form version's field list to show. */
export function VersionPicker({ value, options }: { value: string; options: { value: string; label: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  return (
    <div className="w-full space-y-1.5 sm:w-72">
      <Label htmlFor="form-version">{t("surveys.fields.version")}</Label>
      <NativeSelect id="form-version" value={value} onChange={(e) => router.push(`${path}?v=${encodeURIComponent(e.target.value)}`)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </NativeSelect>
    </div>
  );
}
