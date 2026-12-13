import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { getIdentity } from "@/modules/identity/server";
import { logoutAction } from "@/modules/identity/actions";
import type { IdentityState } from "@/modules/identity/types";
import { draftsPath } from "@/modules/product-catalog/drafts";
import { getProductDraftAccess } from "@/modules/product-catalog/drafts.server";
import { accountWishlistEnabled } from "@/modules/wishlist/server";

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

const personalControls = [
  { href: "/account/profile", label: "Profile", detail: "Your username and private contact details." },
  { href: "/account/addresses", label: "Saved addresses", detail: "Manage your private address book." },
  { href: "/account/security", label: "Security", detail: "Set up or verify your authenticator." },
];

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
      <p className="eyebrow">Settings / Overview</p>
      {identity.status === "active" ? (
        <>
          <h1 id="identity-heading">Your account.</h1>
          <p className="identity-description">Manage your personal details, saved addresses, and sign-in security.</p>
          <dl className="identity-details settings-card settings-identity">
            <div>
              <dt>Verified email</dt>
              <dd>{identity.email}</dd>
            </div>
            <div>
              <dt>Current role</dt>
              <dd>{identity.actor.role}</dd>
            </div>
          </dl>
          <section className="settings-card settings-controls" aria-labelledby="personal-controls">
            <h2 id="personal-controls">Personal details &amp; privacy</h2>
            {[
              ...personalControls,
              ...(identity.actor.role === "customer" && accountWishlistEnabled()
                ? [{ href: "/account/wishlist", label: "Wishlist", detail: "Manage products saved to your account." }]
                : []),
            ].map(({ href, label, detail }) => (
              <Link className="settings-row" href={href} key={href} prefetch={false}>
                <span><strong>{label}</strong><span>{detail}</span></span>
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            ))}
          </section>
          <nav className="identity-links" aria-label="Additional account controls">
            {["owner", "admin"].includes(identity.actor.role) &&
              identity.actor.aal === "aal2" &&
              identity.actor.hasVerifiedMfa && (
                <>
                  <Link className="identity-text-link" href="/admin" prefetch={false}>
                    Operations dashboard
                  </Link>
                </>
              )}
          {delegatedDrafts && (
              <Link className="identity-text-link" href={draftsPath} prefetch={false}>
                Product drafts
              </Link>
          )}
          </nav>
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
