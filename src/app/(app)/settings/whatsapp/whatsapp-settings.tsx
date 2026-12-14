"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PlugZap, Send } from "lucide-react";
import { FormMessage } from "@/components/auth/form-message";
import { FigureList } from "@/components/dashboard/overview";
import { Empty } from "@/components/dashboard/parts";
import { Panel } from "@/components/panel";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBusinessDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { displayPhone } from "@/lib/leads";
import { WHATSAPP_MODES, type WhatsAppMode } from "@/lib/whatsapp";
import { saveWhatsAppSettings, sendWhatsAppTest, testWhatsAppConnection, type WhatsAppResult } from "@/server/whatsapp/actions";
import type { ApiLogRow, SenderOverview, WhatsAppConfig } from "@/server/whatsapp/queries";

type Keys = { training: boolean; token: boolean; phoneNumberId: boolean; businessAccountId: boolean; appSecret: boolean; verifyToken: boolean };

const OPTION =
  "flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-card p-3 text-sm transition-colors hover:border-input has-checked:border-brand-highlight/55 has-checked:bg-brand-highlight/6 has-focus-visible:ring-3 has-focus-visible:ring-ring/50";
const TEXTAREA =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm";
const when = (v: string | null) => (v ? formatBusinessDateTime(new Date(v)) : "—");

/** A short confirmation with a summary box (R1–R12: pop-ups only for confirmations). */
function Confirm({ open, title, body, summary, confirm, pending, onCancel, onConfirm }: {
  open: boolean; title: string; body: string; summary: React.ReactNode; confirm: string; pending: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="normal-case">{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <div className="rounded-[10px] border border-border bg-muted/50 p-3 text-[13px]">{summary}</div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>{t("whatsapp.cancel")}</Button>
          <Button type="button" disabled={pending} onClick={onConfirm}>{pending ? t("whatsapp.working") : confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const Line = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-muted-foreground">{label}</span><span className="text-right font-semibold">{value}</span></div>
);

function Connection({ config, keys }: { config: WhatsAppConfig; keys: Keys }) {
  const router = useRouter();
  const [result, setResult] = useState<WhatsAppResult>();
  const [pending, start] = useTransition();
  const ready = !keys.training && keys.token && keys.phoneNumberId && keys.businessAccountId;
  const c = config.last_check;
  const status = keys.training ? "training" : !ready ? "keys" : config.last_check_ok === null ? "unchecked" : config.last_check_ok ? "connected" : "failed";
  const badge = { training: "reversed", keys: "pending", unchecked: "pending", connected: "approved", failed: "rejected" } as const;
  return (
    <Panel
      title={t("whatsapp.connection.title")}
      description={t("whatsapp.connection.body")}
      action={<StatusBadge status={badge[status]} label={t(`whatsapp.connection.status.${status}` as MessageKey)} />}
    >
      <div className="flex flex-col gap-4">
        {status === "training" ? (
          <p className="text-sm text-muted-foreground">{t("whatsapp.connection.trainingNote")}</p>
        ) : (
          <>
            <FigureList
              size="md"
              className="grid-cols-2 md:grid-cols-3"
              items={[
                [t("whatsapp.connection.number"), c?.display_phone_number ?? "—"],
                [t("whatsapp.connection.name"), c?.verified_name ?? "—"],
                [t("whatsapp.connection.nameStatus"), c?.name_status ?? "—"],
                [t("whatsapp.connection.quality"), c?.quality_rating ?? "—"],
                [t("whatsapp.connection.limit"), c?.messaging_limit ?? "—"],
                [t("whatsapp.connection.lastCheck"), when(config.last_check_at)],
              ]}
            />
            <div className="grid gap-1 border-t border-border/60 pt-3 text-[13px]">
              <Line label={t("whatsapp.connection.keyToken")} value={t(keys.token ? "whatsapp.connection.keySet" : "whatsapp.connection.keyMissing")} />
              <Line label={t("whatsapp.connection.keyPhone")} value={t(keys.phoneNumberId ? "whatsapp.connection.keySet" : "whatsapp.connection.keyMissing")} />
              <Line label={t("whatsapp.connection.keyAccount")} value={t(keys.businessAccountId ? "whatsapp.connection.keySet" : "whatsapp.connection.keyMissing")} />
              <Line label={t("whatsapp.connection.lastOk")} value={when(config.last_ok_at)} />
              <Line label={t("whatsapp.connection.lastFailed")} value={when(config.last_failed_at)} />
            </div>
            {!ready ? <p className="text-[13px] text-muted-foreground">{t("whatsapp.connection.keysHint")}</p> : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" disabled={pending || !ready} className="h-11 md:h-9"
                onClick={() => start(async () => { const r = await testWhatsAppConnection(); setResult(r); router.refresh(); })}>
                <PlugZap aria-hidden="true" />{pending ? t("whatsapp.working") : t("whatsapp.connection.test")}
              </Button>
            </div>
            <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />
          </>
        )}
      </div>
    </Panel>
  );
}

function Sending({ config }: { config: WhatsAppConfig }) {
  const router = useRouter();
  const [mode, setMode] = useState<WhatsAppMode>(config.mode);
  const [numbers, setNumbers] = useState(config.test_numbers.map((n) => displayPhone(n)).join("\n"));
  const [support, setSupport] = useState(config.support_contact ?? "");
  const [limit, setLimit] = useState(String(config.daily_limit));
  const [confirmLive, setConfirmLive] = useState(false);
  const [result, setResult] = useState<WhatsAppResult>();
  const [pending, start] = useTransition();
  const list = numbers.split(/[\n,;]+/).map((n) => n.trim()).filter(Boolean);
  const save = () =>
    start(async () => {
      const r = await saveWhatsAppSettings(mode, list, support, Number(limit));
      setResult(r);
      setConfirmLive(false);
      if (r.ok) router.refresh();
    });
  return (
    <Panel title={t("whatsapp.sending.title")} description={t("whatsapp.sending.body")}>
      <div className="grid gap-4">
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm leading-none font-semibold">{t("whatsapp.sending.mode")}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {WHATSAPP_MODES.map((m) => (
              <label key={m} className={OPTION}>
                <input type="radio" name="wa-mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="mt-0.5 size-5 shrink-0 accent-[#047B95]" />
                <span>
                  <span className="font-semibold">{t(`whatsapp.modes.${m}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`whatsapp.modeHints.${m}`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="wa-numbers">{t("whatsapp.sending.testNumbers")}</Label>
            <textarea id="wa-numbers" rows={3} value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder="063 400 0001" className={TEXTAREA} aria-describedby="wa-numbers-hint" />
            <p id="wa-numbers-hint" className="text-xs text-muted-foreground">{t("whatsapp.sending.testNumbersHint")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wa-support">{t("whatsapp.sending.support")}</Label>
            <Input id="wa-support" value={support} maxLength={80} onChange={(e) => setSupport(e.target.value)} className="h-11 md:h-9" aria-describedby="wa-support-hint" />
            <p id="wa-support-hint" className="text-xs text-muted-foreground">{t("whatsapp.sending.supportHint")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wa-limit">{t("whatsapp.sending.dailyLimit")}</Label>
            <Input id="wa-limit" type="number" inputMode="numeric" min={1} max={100000} value={limit} onChange={(e) => setLimit(e.target.value)} className="h-11 md:h-9"
              aria-describedby="wa-limit-hint" />
            <p id="wa-limit-hint" className="text-xs text-muted-foreground">{t("whatsapp.sending.dailyLimitHint")}</p>
          </div>
        </div>
        <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />
        <div>
          <Button type="button" disabled={pending} className="h-11 md:h-9"
            onClick={() => (mode === "live" && config.mode !== "live" ? setConfirmLive(true) : save())}>
            {pending ? t("whatsapp.working") : t("whatsapp.sending.save")}
          </Button>
        </div>
      </div>
      <Confirm
        open={confirmLive}
        title={t("whatsapp.sending.liveTitle")}
        body={t("whatsapp.sending.liveBody")}
        summary={<><Line label={t("whatsapp.sending.mode")} value={t("whatsapp.modes.live")} /><Line label={t("whatsapp.sending.support")} value={support || "—"} /></>}
        confirm={t("whatsapp.sending.liveConfirm")}
        pending={pending}
        onCancel={() => setConfirmLive(false)}
        onConfirm={save}
      />
    </Panel>
  );
}

/** The campaign sender (W5): whether it may send now, today's count, Meta's last update and the webhook set-up. */
function Sender({ sender, keys, webhookUrl }: { sender: SenderOverview | null; keys: Keys; webhookUrl: string }) {
  if (!sender) return null;
  const badge = { off: "reversed", hours: "onHold", limit: "pending", ok: "approved" } as const;
  return (
    <Panel title={t("whatsapp.sender.title")} description={t("whatsapp.sender.body")}
      action={<StatusBadge status={badge[sender.state]} label={t(`whatsapp.sender.states.${sender.state}`)} />}>
      <div className="flex flex-col gap-4">
        <FigureList size="md" className="grid-cols-2 md:grid-cols-4" items={[
          [t("whatsapp.sender.used"), `${sender.used} / ${sender.daily_limit}`],
          [t("whatsapp.sender.left"), String(sender.left)],
          [t("whatsapp.sender.campaigns"), String(sender.sending)],
          [t("whatsapp.sender.lastUpdate"), when(sender.last_status_at)],
        ]} />
        {keys.training ? <p className="text-sm text-muted-foreground">{t("whatsapp.sender.trainingNote")}</p> : (
          <div className="grid gap-1 border-t border-border/60 pt-3 text-[13px]">
            <Line label={t("whatsapp.sender.webhook")} value={<span className="font-mono text-xs break-all">{webhookUrl}</span>} />
            <Line label={t("whatsapp.sender.keyVerify")} value={t(keys.verifyToken ? "whatsapp.connection.keySet" : "whatsapp.connection.keyMissing")} />
            <Line label={t("whatsapp.sender.keySecret")} value={t(keys.appSecret ? "whatsapp.connection.keySet" : "whatsapp.connection.keyMissing")} />
            <p className="mt-2 text-muted-foreground">{t("whatsapp.sender.webhookHint")}</p>
          </div>
        )}
      </div>
    </Panel>
  );
}

function TestMessage({ config, ready }: { config: WhatsAppConfig; ready: boolean }) {
  const router = useRouter();
  const [to, setTo] = useState(config.test_numbers[0] ?? "");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<WhatsAppResult>();
  const [pending, start] = useTransition();
  const blocked = !ready ? t("whatsapp.test.needKeys") : config.mode === "off" ? t("whatsapp.test.modeOff") : config.test_numbers.length === 0 ? t("whatsapp.test.needNumbers") : null;
  return (
    <Panel title={t("whatsapp.test.title")} description={t("whatsapp.test.body")}>
      <div className="grid gap-4">
        {blocked ? <p className="text-[13px] text-muted-foreground">{blocked}</p> : null}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="wa-to">{t("whatsapp.test.to")}</Label>
            <NativeSelect id="wa-to" value={to} disabled={config.test_numbers.length === 0} onChange={(e) => setTo(e.target.value)}>
              {config.test_numbers.map((n) => <option key={n} value={n}>{displayPhone(n)}</option>)}
            </NativeSelect>
          </div>
          <Button type="button" disabled={Boolean(blocked) || !to || pending} className="h-11 md:h-9" onClick={() => { setResult(undefined); setOpen(true); }}>
            <Send aria-hidden="true" />{t("whatsapp.test.send")}
          </Button>
        </div>
        <FormMessage error={result?.error} notice={result?.ok ? result.message : undefined} />
      </div>
      <Confirm
        open={open}
        title={t("whatsapp.test.confirmTitle")}
        body={t("whatsapp.test.confirmBody")}
        summary={<><Line label={t("whatsapp.test.to")} value={to ? displayPhone(to) : "—"} /><Line label={t("whatsapp.test.template")} value="hello_world" /></>}
        confirm={t("whatsapp.test.send")}
        pending={pending}
        onCancel={() => setOpen(false)}
        onConfirm={() => start(async () => { const r = await sendWhatsAppTest(to); setResult(r); setOpen(false); router.refresh(); })}
      />
    </Panel>
  );
}

function CallLog({ log }: { log: ApiLogRow[] }) {
  return (
    <Panel title={t("whatsapp.log.title")} description={t("whatsapp.log.body")}>
      {log.length === 0 ? (
        <Empty text={t("whatsapp.log.none")} />
      ) : (
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead>{t("whatsapp.log.when")}</TableHead>
              <TableHead>{t("whatsapp.log.what")}</TableHead>
              <TableHead>{t("whatsapp.log.result")}</TableHead>
              <TableHead>{t("whatsapp.log.by")}</TableHead>
              <TableHead>{t("whatsapp.log.reference")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {log.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="tabular-nums">{when(r.occurred_at)}</TableCell>
                <TableCell>{t(`whatsapp.operations.${r.operation}` as MessageKey)}</TableCell>
                <TableCell className="whitespace-normal">
                  <StatusBadge status={r.ok ? "approved" : "rejected"} label={t(r.ok ? "whatsapp.log.ok" : "whatsapp.log.failed")} />
                  {!r.ok ? (
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {t(`whatsapp.categories.${r.error_category ?? "unknown"}` as MessageKey)}
                      {r.error_code ? ` · ${t("whatsapp.log.code", { code: r.error_code })}` : r.http_status ? ` · HTTP ${r.http_status}` : ""}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>{r.actor ?? "—"}</TableCell>
                <TableCell className="max-w-[12rem] truncate font-mono text-xs">{r.meta_message_id ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

/** Settings → WhatsApp (W1, D-60): connection, sending mode, test message and the call log. */
export function WhatsAppSettings({ config, log, keys, sender, webhookUrl }: {
  config: WhatsAppConfig; log: ApiLogRow[]; keys: Keys; sender: SenderOverview | null; webhookUrl: string;
}) {
  const ready = !keys.training && keys.token && keys.phoneNumberId && keys.businessAccountId;
  return (
    <div className="flex flex-col gap-4 md:gap-[18px] xl:gap-5">
      <Connection config={config} keys={keys} />
      <Sending config={config} />
      <Sender sender={sender} keys={keys} webhookUrl={webhookUrl} />
      <TestMessage config={config} ready={ready} />
      <CallLog log={log} />
    </div>
  );
}
