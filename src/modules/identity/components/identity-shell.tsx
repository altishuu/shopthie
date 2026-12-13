import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { ArrowUpRight, ClipboardList, Heart, LayoutGrid, MapPin, Package, Shield, UserRound, Users } from "lucide-react";
import { getIdentity } from "@/modules/identity/server";
import { canEnterStaffWorkspace } from "@/modules/identity/policy";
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
  | { kind: "account"; path: AccountPath };
type WorkspaceLink = { href: string; label: string; current?: "page" | "location" };

export async function SettingsReturnLink() {
  const identity = await getIdentity();
  const staff = canEnterStaffWorkspace(identity);
  return <a className="workspace-return" href={staff ? "/admin" : "/shop"}>{staff ? "Operations" : "Store"} <ArrowUpRight size={15} aria-hidden="true" /></a>;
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
  "/admin/products": Package,
  "/admin/products/drafts": Package,
};

export function WorkspaceNavigation({
  label,
  links,
}: {
  label: string;
  links: readonly WorkspaceLink[];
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
    return (
      <main id="main" className={`workspace-surface ${workspace.kind}-workspace`} data-workspace-path={workspace.path} tabIndex={-1}>
        <header className="workspace-topbar">
          <div className="workspace-topbar-inner">
            <div className="workspace-brand" aria-label={admin ? "Shopthie operations" : "Shopthie settings"}>
              <span className="workspace-mark" aria-hidden="true">S</span>
              <span>shopthie</span>
              <span className="workspace-channel">{admin ? "Operations" : "Settings"}</span>
            </div>
            {admin ? workspace.utilities : (
              <Suspense fallback={null}>
                <SettingsReturnLink />
              </Suspense>
            )}
          </div>
        </header>
        <div className="workspace-grid">
          <aside className="workspace-sidebar" aria-label={admin ? "Shopthie Admin" : "Account workspace"}>
            <h2 className="workspace-navigation-title">{admin ? "Shopthie Admin" : "Personal settings"}</h2>
            {admin ? workspace.sidebar : (
              <WorkspaceNavigation label="Account sections" links={accountNavigation.map((link) => ({ ...link, current: workspace.path === link.href ? "page" : undefined }))} />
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
