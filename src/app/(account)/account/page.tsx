import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { getIdentity } from "@/modules/identity/server";
import { logoutAction } from "@/modules/identity/actions";
import type { IdentityState } from "@/modules/identity/types";
import { draftsPath } from "@/modules/product-catalog/drafts";
import { getProductDraftAccess } from "@/modules/product-catalog/drafts.server";

export const metadata: Metadata = {
  title: "Your account",
  robots: { index: false, follow: false },
};

const accessMessages = {
  unprovisioned:
    "Your sign-in is valid, but account access has not been provisioned. No account details are available.",
  unverified:
    "Your email address has not been confirmed. Account access remains unavailable until your email is verified.",
  suspended: "Access to this account is suspended. No private account details are available.",
} as const;

async function AccountContent() {
  const identity: IdentityState = await getIdentity();
  if (identity.status === "guest") redirect("/login");
  if (identity.status === "mfa_required") redirect("/account/security");
  const delegatedDrafts =
    identity.status === "active" &&
    identity.actor.role !== "owner" &&
    (await getProductDraftAccess(identity)).status === "ready";

  return (
    <>
      <p className="eyebrow">Account access</p>
      {identity.status === "active" ? (
        <>
          <h1 id="identity-heading">Your account.</h1>
          <p className="identity-description">You are signed in to Shopthie.</p>
          <dl className="identity-details">
            <div>
              <dt>Verified email</dt>
              <dd>{identity.email}</dd>
            </div>
            <div>
              <dt>Current role</dt>
              <dd>{identity.actor.role}</dd>
            </div>
          </dl>
          <p className="identity-description">
            {identity.actor.role === "customer" && (
              <>
                <Link className="identity-text-link" href="/account/owner-setup" prefetch={false}>
                  Owner setup
                </Link>
              </>
            )}
            {["owner", "admin"].includes(identity.actor.role) &&
              identity.actor.aal === "aal2" &&
              identity.actor.hasVerifiedMfa && (
                <>
                  <Link className="identity-text-link" href="/admin" prefetch={false}>
                    Staff entry
                  </Link>
                </>
              )}
          </p>
          {delegatedDrafts && (
            <p className="identity-description">
              <Link className="identity-text-link" href={draftsPath} prefetch={false}>
                Product drafts
              </Link>
            </p>
          )}
        </>
      ) : (
        <>
          <h1 id="identity-heading">
            {identity.status === "unavailable"
              ? "Account access is unavailable."
              : "Account access restricted."}
          </h1>
          <p className="identity-description">
            {identity.status === "unavailable" ? identity.message : accessMessages[identity.status]}
          </p>
        </>
      )}
      <form action={logoutAction}>
        <button className="identity-button" type="submit">
          Sign out
        </button>
      </form>
    </>
  );
}

export default function AccountPage() {
  return (
    <IdentityShell workspace={{ kind: "account", path: "/account" }}>
      <Suspense
        fallback={
          <>
            <h1 id="identity-heading">Checking account access.</h1>
            <p className="identity-description" role="status">
              Checking your session securely…
            </p>
          </>
        }
      >
        <AccountContent />
        <RouteMotionReady />
      </Suspense>
    </IdentityShell>
  );
}
