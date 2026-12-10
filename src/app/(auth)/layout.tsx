import { CenteredCard } from "@/components/layout/centered-card";

/** Sign-in screens: one white card on the brand page background, logo on white (brand rule). Redesign R12. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <CenteredCard>{children}</CenteredCard>;
}
