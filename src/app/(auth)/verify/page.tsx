import type { Metadata } from "next";
import { Suspense } from "react";
import { MessageSquareText } from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { CardHeading } from "@/components/layout/centered-card";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSessionInfo } from "@/server/auth/session";
import { SmsNotice } from "./sms-notice";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: t("auth.verify") };

async function VerifyIntro() {
  const supabase = await createSupabaseServerClient();
  const info = supabase ? await getSessionInfo(supabase) : null;
  const text = info?.phone_hint
    ? t("auth.verifyIntro", { phone: info.phone_hint })
    : t("auth.verifyIntroNoPhone");
  return <>{text}</>;
}

export default function VerifyPage() {
  return (
    <>
      <CardHeading
        icon={MessageSquareText}
        title={t("auth.verifyTitle")}
        intro={
          <Suspense fallback={<Skeleton className="mx-auto h-10 w-64 max-w-full" />}>
            <VerifyIntro />
          </Suspense>
        }
      />
      <Suspense fallback={null}>
        <SmsNotice />
      </Suspense>
      <VerifyForm />
      <div className="mt-5 flex justify-center border-t border-border/60 pt-4">
        <SignOutButton label="auth.useAnotherAccount" variant="link" />
      </div>
    </>
  );
}
