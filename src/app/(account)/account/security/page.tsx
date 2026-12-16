import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import {
  IdentityShell,
  PrivateSettings,
  SettingsUnavailable,
} from "@/modules/identity/components/identity-shell";
import { SecurityManager } from "@/modules/identity/mfa/components/security-manager";
import { getMfaPageState } from "@/modules/identity/mfa/server";

import "@/app/security.css";

export const metadata: Metadata = {
  title: "Account security",
  robots: { index: false, follow: false },
};

async function SecurityContent() {
  const state = await getMfaPageState();
  if (state.status === "guest") redirect("/login");
  return (
    <>
      <p className="eyebrow">Settings / Sign-in</p>
      <h1 id="identity-heading">Account security.</h1>
      {state.status === "ready" ? (
        <PrivateSettings subject={state.subject} security>
          <div className="settings-card">
            <SecurityManager key={state.subject} initialContext={state} />
          </div>
        </PrivateSettings>
      ) : (
        <SettingsUnavailable section="security" message={state.message} />
      )}

      <Link className="identity-text-link" href="/account" prefetch={false}>
        Back to account
      </Link>
    </>
  );
}

export default function SecurityPage() {
  return (
    <IdentityShell workspace={{ kind: "account", path: "/account/security" }}>
      <Suspense
        fallback={
          <>
            <h1 id="identity-heading">Checking account security.</h1>
            <p className="identity-description" role="status">
              Checking private security access…
            </p>
          </>
        }
      >
        <SecurityContent />
        <RouteMotionReady />
      </Suspense>
    </IdentityShell>
  );
}
