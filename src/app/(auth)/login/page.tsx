import type { Metadata } from "next";
import { Suspense } from "react";
import { FormMessage } from "@/components/auth/form-message";
import { CardHeading } from "@/components/layout/centered-card";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/lib/i18n";
import { getSupabasePublicEnv } from "@/lib/supabase/env";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: t("auth.signIn") };

export default function LoginPage() {
  const configured = getSupabasePublicEnv() !== null;
  return (
    <>
      <CardHeading title={t("auth.signInTitle")} intro={t("auth.signInIntro")} />
      {configured ? (
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <LoginForm />
        </Suspense>
      ) : (
        <FormMessage error={t("auth.notConfigured")} />
      )}
      {/* Owner request, 19 Dec 2026. */}
      <p className="mt-6 border-t border-border/60 pt-4 text-center text-xs text-muted-foreground">{t("auth.copyright")}</p>
    </>
  );
}
