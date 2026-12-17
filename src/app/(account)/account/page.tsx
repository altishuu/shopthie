import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight, Heart, MapPin, Package, ShieldCheck, UserRound } from "lucide-react";
import { ordersEnabled } from "@/modules/orders/server";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { IdentityShell, PrivateSettings } from "@/modules/identity/components/identity-shell";
import { getIdentity } from "@/modules/identity/server";

import type { IdentityState } from "@/modules/identity/types";
import { draftsPath } from "@/modules/product-catalog/drafts";
import { getProductDraftAccess } from "@/modules/product-catalog/drafts.server";
import { accountWishlistEnabled } from "@/modules/wishlist/server";
import { getWorkPageState } from "@/modules/work/server";

async function StaffLink({ subject }: { subject: string }) {
  const work = await getWorkPageState();
  if (work.status !== "ready" || work.entry.role !== "customer" || work.entry.subject !== subject)
    return null;
  return (
    <Link className="identity-text-link" href="/staff" prefetch={false}>
      Staff workspace
    </Link>
  );
}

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
  {
    href: "/account/profile",
    label: "Profile",
    detail: "Edit your username and phone number.",
    icon: UserRound,
  },
  {
    href: "/account/addresses",
    label: "Saved addresses",
    detail: "Organize addresses and choose a default.",
    icon: MapPin,
  },
  {
    href: "/account/security",
    label: "Security",
    detail: "Manage your sign-in checks.",
    icon: ShieldCheck,
  },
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
        <PrivateSettings subject={identity.actor.userId}>
          <h1 id="identity-heading">Your account.</h1>
          <dl className="identity-details settings-card settings-identity">
            <div>
              <dt>Verified email</dt>
              <dd>{identity.email}</dd>
            </div>
            <div>
              <dt>Current role</dt>
              <dd className="settings-role">{identity.actor.role}</dd>
            </div>
            <div>
              <dt>Sign-in security</dt>
              <dd>
                {identity.actor.hasVerifiedMfa
                  ? "Extra sign-in check enabled"
                  : "Authenticator not set up"}
              </dd>
            </div>
          </dl>
          <section className="settings-controls" aria-labelledby="personal-controls">
            <h2 id="personal-controls">Personal details &amp; privacy</h2>
            {[
              ...personalControls,
              ...(identity.actor.role === "customer" && ordersEnabled()
                ? [
                    {
                      href: "/checkout",
                      label: "Your orders",
                      detail: "View receipts or cancel an order.",
                      icon: Package,
                    },
                  ]
                : []),
              ...(identity.actor.role === "customer" && accountWishlistEnabled()
                ? [
                    {
                      href: "/account/wishlist",
                      label: "Saved items",
                      detail: "Review favorites or import guest saves.",
                      icon: Heart,
                    },
                  ]
                : []),
            ].map(({ href, label, detail, icon: Icon }) => (
              <Link className="settings-row" href={href} key={href} prefetch={false}>
                <Icon size={22} aria-hidden="true" />
                <span>
                  <strong>{label}</strong>
                  <span>{detail}</span>
                </span>
                <ArrowUpRight size={17} aria-hidden="true" />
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
            {identity.actor.role === "customer" && identity.actor.aal === "aal2" && (
              <StaffLink subject={identity.actor.userId} />
            )}
            {delegatedDrafts && (
              <Link className="identity-text-link" href={draftsPath} prefetch={false}>
                Product drafts
              </Link>
            )}
          </nav>
        </PrivateSettings>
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
          {identity.status === "unavailable" && (
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a href="/account" className="identity-text-link">
              Retry account access
            </a>
          )}
        </>
      )}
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
