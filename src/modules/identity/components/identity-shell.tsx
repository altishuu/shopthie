import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import {
  ArrowUpRight,
  CalendarDays,
  ClipboardList,
  Heart,
  LayoutGrid,
  MapPin,
  Package,
  Shield,
  UserRound,
  Users,
} from "lucide-react";
import { getIdentity } from "@/modules/identity/server";
import { canEnterStaffWorkspace } from "@/modules/identity/policy";
import { accountWishlistEnabled } from "@/modules/wishlist/server";
import { logoutAction } from "@/modules/identity/actions";
import { SignOutButton } from "./sign-out-button";
import { SettingsPrivacy } from "./settings-privacy";
import { getMfaPageState } from "@/modules/identity/mfa/server";
import "@/app/identity.css";

const accountNavigation = [
  { href: "/account", label: "Overview" },
  { href: "/account/profile", label: "Profile" },
  { href: "/account/addresses", label: "Saved addresses" },
  { href: "/account/security", label: "Security" },
] as const;

type AccountPath = (typeof accountNavigation)[number]["href"] | "/account/wishlist";
type Workspace =
  | { kind: "admin"; path: string; sidebar: ReactNode; utilities: ReactNode }
  | { kind: "staff"; path: "/staff"; sidebar: ReactNode; utilities: ReactNode }
  | { kind: "account"; path: AccountPath };
type WorkspaceLink = { href: string; label: string; current?: "page" | "location" };

// Bind this check to the subject of the actual private read, never a selected
// account. The security page is also available to MFA-pending sessions.
export function PrivateSettings({
  subject,
  security = false,
  children,
}: {
  subject: string;
  security?: boolean;
  children: ReactNode;
}) {
  async function checkAction() {
    "use server";
    if (security) {
      const state = await getMfaPageState();
      return state.status === "ready" && state.subject === subject;
    }
    const identity = await getIdentity();
    return identity.status === "active" && identity.actor.userId === subject;
  }
  return <SettingsPrivacy checkAction={checkAction}>{children}</SettingsPrivacy>;
}

export function SettingsUnavailable({
  section,
  message,
}: {
  section: "profile" | "addresses" | "security";
  message: string;
}) {
  return (
    <div className="settings-card">
      <p className="identity-error" role="alert">
        {message}
      </p>
      <div className="identity-links">
        <a href={`/account/${section}`}>Retry {section}</a>
        {section !== "security" && (
          <Link href="/account/security" prefetch={false}>
            Check sign-in security
          </Link>
        )}
      </div>
    </div>
  );
}

export async function SettingsReturnLink() {
  const identity = await getIdentity();
  const staff = canEnterStaffWorkspace(identity);
  return (
    <a className="workspace-return" href={staff ? "/admin" : "/shop"}>
      {staff ? "Operations" : "Store"} <ArrowUpRight size={15} aria-hidden="true" />
    </a>
  );
}

const navigationIcons: Record<string, typeof LayoutGrid> = {
  "/account": LayoutGrid,
  "/account/profile": UserRound,
  "/account/addresses": MapPin,
  "/account/security": Shield,
  "/account/wishlist": Heart,
  "/admin": LayoutGrid,
  "/admin/customers": Users,
  "/admin/audit": ClipboardList,
  "/admin/staff": Shield,
  "/admin/shifts": CalendarDays,
  "/admin/products": Package,
  "/admin/products/drafts": Package,
};

async function SavedItemsLink({ current }: { current: boolean }) {
  const identity = await getIdentity();
  if (identity.status !== "active" || identity.actor.role !== "customer") return null;
  return (
    <li>
      <Link href="/account/wishlist" prefetch={false} aria-current={current ? "page" : undefined}>
        <Heart size={17} aria-hidden="true" />
        Saved items
      </Link>
    </li>
  );
}

export function WorkspaceNavigation({
  label,
  links,
  accountPath,
}: {
  label: string;
  links: readonly WorkspaceLink[];
  accountPath?: AccountPath;
}) {
  return (
    <nav className="workspace-navigation" aria-label={label}>
      <ul>
        {links.map(({ href, label, current }) => {
          const Icon = navigationIcons[href];
          return (
            <li key={href}>
              <Link href={href} aria-current={current} prefetch={false}>
                {Icon && <Icon size={17} aria-hidden="true" />}
                {label}
              </Link>
            </li>
          );
        })}
        {accountPath && accountWishlistEnabled() && (
          <Suspense fallback={null}>
            <SavedItemsLink current={accountPath === "/account/wishlist"} />
          </Suspense>
        )}
      </ul>
    </nav>
  );
}

export function IdentityShell({
  children,
  workspace,
}: {
  children: ReactNode;
  workspace?: Workspace;
}) {
  if (workspace) {
    const admin = workspace.kind === "admin";
    const staff = workspace.kind === "staff";
    return (
      <main
        id="main"
        className={`workspace-surface ${workspace.kind}-workspace`}
        data-workspace-path={workspace.path}
        tabIndex={-1}
      >
        <header className="workspace-topbar">
          <div className="workspace-topbar-inner">
            <div
              className="workspace-brand"
              aria-label={
                admin ? "Shopthie operations" : staff ? "Shopthie staff" : "Shopthie settings"
              }
            >
              <span className="workspace-mark" aria-hidden="true">
                S
              </span>
              <span>shopthie</span>
              <span className="workspace-channel">
                {admin ? "Operations" : staff ? "Staff" : "Settings"}
              </span>
            </div>
            {workspace.kind !== "account" ? (
              workspace.utilities
            ) : (
              <div className="settings-actions">
                <Suspense fallback={null}>
                  <SettingsReturnLink />
                </Suspense>
                <form action={logoutAction}>
                  <SignOutButton />
                </form>
              </div>
            )}
          </div>
        </header>
        <div className="workspace-grid">
          <aside
            className="workspace-sidebar"
            aria-label={admin ? "Shopthie Admin" : staff ? "Staff workspace" : "Account workspace"}
          >
            <h2 className="workspace-navigation-title">
              {admin ? "Shopthie Admin" : staff ? "Shopthie Staff" : "Personal settings"}
            </h2>
            {workspace.kind !== "account" ? (
              workspace.sidebar
            ) : (
              <WorkspaceNavigation
                label="Account sections"
                accountPath={workspace.path}
                links={accountNavigation.map((link) => ({
                  ...link,
                  current: workspace.path === link.href ? "page" : undefined,
                }))}
              />
            )}
          </aside>
          <section className="identity-panel workspace-content" aria-labelledby="identity-heading">
            {children}
          </section>
        </div>
      </main>
    );
  }
  return (
    <main id="main" className="identity-page container" tabIndex={-1}>
      <div className="identity-layout">
        <aside className="identity-intro" aria-label="Shopthie accounts">
          <p className="eyebrow">Your Shopthie</p>
          <p className="identity-statement">
            A little space.
            <br />
            For your everyday.
          </p>
          <p className="identity-description">
            Thoughtfully chosen technology. A considered place to come back to.
          </p>
          <Link className="identity-text-link" href="/shop">
            Back to the edit
          </Link>
        </aside>
        <section className="identity-panel" aria-labelledby="identity-heading">
          {children}
        </section>
      </div>
      <RouteMotionReady />
    </main>
  );
}
