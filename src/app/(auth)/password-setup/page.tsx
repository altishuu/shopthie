import type { Metadata } from "next";
import Link from "next/link";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { PasswordSetupForm } from "@/modules/identity/password-setup/form";

export const metadata: Metadata = {
  title: "Set up your password",
  robots: { index: false, follow: false },
};

export default function PasswordSetupPage() {
  return (
    <IdentityShell>
      <p className="eyebrow">Private account setup</p>
      <h1 id="identity-heading">Set your password.</h1>
      <p className="identity-description">
        Enter the email address and one-time code from your Shopthie invitation or recovery email.
      </p>
      <PasswordSetupForm />
      <p className="identity-description">
        Codes expire. Request a fresh invitation or recovery email if yours is stale, then set your
        password and sign in. Existing authenticator checks remain in place.
      </p>
      <Link className="identity-text-link" href="/login">
        Back to sign in
      </Link>
    </IdentityShell>
  );
}
