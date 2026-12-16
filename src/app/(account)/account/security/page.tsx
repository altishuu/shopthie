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
import { getWorkPageState } from "@/modules/work/server";

import "@/app/security.css";

export const metadata: Metadata = {
  title: "Account security",
  robots: { index: false, follow: false },
};

type SecurityProps = { searchParams: Promise<{ next?: string | string[] }> };
async function SecurityContent(props: SecurityProps) {
  const state = await getMfaPageState();
  if (state.status === "guest") redirect("/login");
  const work =
    state.status === "ready" &&
    state.role === "customer" &&
    state.aal === "aal2" &&
    (await props.searchParams).next === "/staff"
      ? await getWorkPageState()
      : null;
  return (
    <>
      <p className="eyebrow">Settings / Sign-in</p>
      <h1 id="identity-heading">Account security.</h1>
      {state.status === "ready" ? (
        <PrivateSettings subject={state.subject} security>
          <div className="settings-card">
            <SecurityManager key={state.subject} initialContext={state} />
            {work?.status === "ready" &&
              work.entry.role === "customer" &&
              work.entry.subject === state.subject && (
                <Link className="identity-text-link" href="/staff" prefetch={false}>
                  Return to Staff workspace
                </Link>
              )}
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

export default function SecurityPage(props: SecurityProps) {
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
        <SecurityContent searchParams={props.searchParams} />
        <RouteMotionReady />
      </Suspense>
    </IdentityShell>
  );
}
