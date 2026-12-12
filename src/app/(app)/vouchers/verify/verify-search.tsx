"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { QrCode, Search } from "lucide-react";
import { InfoStrip } from "@/components/info-strip";
import { Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/lib/i18n";

/** "sg7kq4mx2phd" → "SG-7KQ4M-X2PHD" while typing, so it matches the printed card. */
export function formatCode(input: string) {
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  return [s.slice(0, 2), s.slice(2, 7), s.slice(7, 12)].filter(Boolean).join("-");
}

/** Type the code from the card; scanning the QR with the phone camera opens the result directly. */
export function VerifySearch({ initial = "" }: { initial?: string }) {
  const router = useRouter();
  const [code, setCode] = useState(initial);
  const complete = code.length === 14;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 md:gap-[18px]">
      <InfoStrip icon={QrCode}>{t("vouchers.verify.scanHint")}</InfoStrip>
      <Panel title={t("vouchers.verify.typeTitle")} description={t("vouchers.verify.typeBody")}>
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (complete) router.push(`/vouchers/verify/${code}`);
          }}
        >
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="vv-code">{t("vouchers.col.code")}</Label>
            <Input
              id="vv-code"
              autoComplete="off"
              autoFocus
              spellCheck={false}
              value={code}
              placeholder="SG-XXXXX-XXXXX"
              onChange={(e) => setCode(formatCode(e.target.value))}
              className="h-12 font-mono text-lg font-semibold tracking-wide uppercase"
            />
          </div>
          <Button type="submit" disabled={!complete} className="h-12 sm:w-40">
            <Search aria-hidden="true" />
            {t("vouchers.verify.check")}
          </Button>
        </form>
      </Panel>
    </div>
  );
}
