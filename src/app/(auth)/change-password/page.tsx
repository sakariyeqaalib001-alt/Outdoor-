import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { CardHeading } from "@/components/layout/centered-card";
import { t } from "@/lib/i18n";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: t("auth.savePassword") };

export default function ChangePasswordPage() {
  return (
    <>
      <CardHeading icon={KeyRound} title={t("auth.changePasswordTitle")} intro={t("auth.changePasswordIntro")} />
      <ChangePasswordForm />
      <div className="mt-5 flex justify-center border-t border-border/60 pt-4">
        <SignOutButton label="auth.useAnotherAccount" variant="link" />
      </div>
    </>
  );
}
