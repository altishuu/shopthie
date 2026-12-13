import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { LoginForm } from "@/modules/identity/components/login-form";
import { safeLoginReturnPath } from "@/modules/identity/policy";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };

type LoginSearch = Promise<{ next?: string | string[] }>;

async function LoginFormWithReturn({ searchParams }: { searchParams: LoginSearch }) {
  return <LoginForm next={safeLoginReturnPath((await searchParams).next)} />;
}

export default function LoginPage({ searchParams }: { searchParams: LoginSearch }) {
  return (
    <IdentityShell>
      <p className="eyebrow">Account access</p>
      <h1 id="identity-heading">Welcome back.</h1>
      <p className="identity-description">Sign in with your existing Shopthie account.</p>
      <Suspense fallback={<p role="status">Loading sign-in form…</p>}>
        <LoginFormWithReturn searchParams={searchParams} />
      </Suspense>
      <nav className="identity-links" aria-label="Account help">
        <Link href="/forgot-password">Forgot password?</Link>
        <Link href="/signup">Create an account</Link>
      </nav>
    </IdentityShell>
  );
}
