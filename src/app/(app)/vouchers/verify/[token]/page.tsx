import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, SearchX, XCircle } from "lucide-react";
import { AccessDenied } from "@/components/access-denied";
import { PageShell } from "@/components/layout/page-shell";
import { Notice } from "@/components/notice";
import { FormSkeleton } from "@/components/page-skeleton";
import { CARD, PAD, Panel } from "@/components/panel";
import { Button } from "@/components/ui/button";
import { palette } from "@/lib/brand";
import { formatBusinessDateTime, formatDateOnly } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { can, getAccess } from "@/server/auth/access";
import { listBranches, verifyVoucher } from "@/server/vouchers/redeem-queries";
import { RedeemForm } from "./redeem-form";

export const metadata: Metadata = { title: t("nav.voucherVerify") };

type Params = Promise<{ token: string }>;
type Search = Promise<{ done?: string }>;

const Row = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="flex justify-between gap-4 border-b border-border/60 py-2 text-[13.5px] last:border-0">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="text-right font-semibold text-foreground">{value ?? "—"}</dd>
  </div>
);

/** The result of a scan or a typed code: valid or the reason not, the card and the customer; redeem when valid (V4). */
async function Result({ params, searchParams }: { params: Params; searchParams: Search }) {
  const [{ token }, { done }] = await Promise.all([params, searchParams]);
  const input = decodeURIComponent(token);
  if (!/^([0-9a-fA-F]{32}|[A-Za-z0-9 -]{10,20})$/.test(input)) notFound();
  const access = await getAccess();
  if (!can(access, "vouchers.redeem")) return <AccessDenied />;
  const v = await verifyVoucher(input);

  if (!v.found) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <Notice icon={SearchX} title={t("vouchers.verify.notFoundTitle")} body={t("vouchers.verify.notFoundBody")} />
        <Button asChild variant="outline" className="h-11 self-center"><Link href="/vouchers/verify">{t("vouchers.verify.again")}</Link></Button>
      </div>
    );
  }

  // Just redeemed here: show it as done, not as "already redeemed".
  const justRedeemed = done === "1" && v.verdict === "redeemed";
  const valid = v.verdict === "valid" || justRedeemed;
  const branches = v.choose_branch ? (await listBranches()).filter((b) => v.all_branches || v.branches.some((x) => x.id === b.id)) : [];
  const reason = justRedeemed
    ? t("vouchers.verify.redeemedBody", { branch: v.redeemed_branch ?? "", agent: v.agent ?? "—" })
    : valid
    ? t("vouchers.verify.validBody")
    : t(`vouchers.verify.reasons.${v.verdict}`, {
        date: v.verdict === "redeemed" && v.redeemed_at ? formatBusinessDateTime(new Date(v.redeemed_at)) : v.verdict === "not_started" ? formatDateOnly(v.start_date) : formatDateOnly(v.expiry_date),
        branch: v.redeemed_branch ?? "",
        accepted: v.branches.map((b) => b.name).join(", "),
      });

  return (
    <div className="mx-auto grid w-full max-w-2xl items-start gap-4 md:gap-[18px] xl:max-w-[1040px] xl:grid-cols-[minmax(0,1fr)_320px] xl:gap-5">
      <div className="flex min-w-0 flex-col gap-4 md:gap-[18px] xl:gap-5">
        <section
          className={cn(CARD, PAD, "flex items-start gap-3.5 border-l-[6px]")}
          style={{ borderLeftColor: valid ? palette.green700 : palette.orange700 }}
          role="status"
        >
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-[10px]"
            style={{ backgroundColor: `color-mix(in srgb, ${valid ? palette.green700 : palette.orange700} 12%, white)`, color: valid ? palette.green700 : palette.orange700 }}
          >
            {valid ? <CheckCircle2 className="size-6" /> : <XCircle className="size-6" />}
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-xl leading-tight font-semibold text-foreground normal-case">{t(justRedeemed ? "vouchers.redeem.doneTitle" : valid ? "vouchers.verify.valid" : "vouchers.verify.notValid")}</h2>
            <p className="text-[13.5px] text-muted-foreground">{reason}</p>
            <p className="font-mono text-[15px] font-semibold tracking-wide text-foreground">{v.code}</p>
          </div>
        </section>

        <Panel title={t("vouchers.verify.cardTitle")}>
          <dl>
            <Row label={t("vouchers.verify.cardNo")} value={<span className="tabular-nums">{`No ${String(v.seq).padStart(5, "0")}`}</span>} />
            <Row label={t("vouchers.give.campaign")} value={v.campaign} />
            <Row label={t("vouchers.form.offerLabel")} value={v.offer} />
            <Row label={t("vouchers.form.forLabel")} value={t(`vouchers.customerTypes.${v.customer_type}`)} />
            <Row label={t("vouchers.form.validLabel")} value={<span className="tabular-nums">{`${formatDateOnly(v.start_date)} – ${formatDateOnly(v.expiry_date)}`}</span>} />
            <Row label={t("vouchers.verify.acceptedAt")} value={v.all_branches ? t("vouchers.form.allBranches") : v.branches.map((b) => b.name).join(", ")} />
          </dl>
        </Panel>

        {v.customer_name ? (
          <Panel title={t("vouchers.verify.customerTitle")} description={t("vouchers.verify.customerBody")}>
            <dl>
              <Row label={t("vouchers.give.name")} value={v.customer_name} />
              <Row label={t("vouchers.give.phone")} value={<span className="tabular-nums">{v.phone_masked}</span>} />
              <Row label={t("vouchers.give.city")} value={v.city} />
              <Row label={t("vouchers.verify.givenBy")} value={v.agent} />
            </dl>
          </Panel>
        ) : null}

        {v.redeemed_at ? (
          <Panel title={t("vouchers.verify.redeemedTitle")}>
            <dl>
              <Row label={t("vouchers.verify.redeemedOn")} value={<span className="tabular-nums">{formatBusinessDateTime(new Date(v.redeemed_at))}</span>} />
              <Row label={t("vouchers.verify.branch")} value={v.redeemed_branch} />
              <Row label={t("vouchers.verify.redeemedBy")} value={v.redeemed_by} />
            </dl>
          </Panel>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 xl:sticky xl:top-[calc(var(--env-banner-h,0px)+80px)]">
        {v.verdict === "valid" && !v.own_card ? (
          <RedeemForm
            voucher={v.id}
            code={v.code}
            customer={v.customer_name ?? ""}
            offer={v.offer}
            myBranch={v.my_branch_name}
            branches={branches}
          />
        ) : (
          <section className={cn(CARD, PAD, "flex flex-col gap-3")}>
            <p className="text-[13.5px] text-muted-foreground">{t(justRedeemed ? "vouchers.verify.nextHint" : v.own_card ? "vouchers.redeem.errors.self" : "vouchers.verify.nothingToDo")}</p>
            <Button asChild variant={justRedeemed ? "default" : "outline"} className="h-11 w-full md:h-10"><Link href="/vouchers/verify">{t(justRedeemed ? "vouchers.verify.next" : "vouchers.verify.again")}</Link></Button>
          </section>
        )}
      </div>
    </div>
  );
}

export default function VerifyResultPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <PageShell title={t("vouchers.verify.title")} fallback={<FormSkeleton />}>
      <Result params={params} searchParams={searchParams} />
    </PageShell>
  );
}
