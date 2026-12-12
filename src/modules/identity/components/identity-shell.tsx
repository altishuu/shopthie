import type { ReactNode } from "react";
import Link from "next/link";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import "@/app/identity.css";

const accountNavigation = [
  { href: "/account", label: "Overview" },
  { href: "/account/profile", label: "Profile" },
  { href: "/account/addresses", label: "Saved addresses" },
  { href: "/account/security", label: "Security" },
] as const;

type AccountPath = (typeof accountNavigation)[number]["href"] | "/account/wishlist";
type Workspace =
  { kind: "admin"; path: string; sidebar: ReactNode } | { kind: "account"; path: AccountPath };
type WorkspaceLink = { href: string; label: string; current?: "page" | "location" };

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
        {links.map(({ href, label, current }) => (
          <li key={href}>
            <Link href={href} aria-current={current} prefetch={false}>
              {label}
            </Link>
          </li>
        ))}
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
  return (
    <main
      id="main"
      className={`identity-page container${workspace ? ` ${workspace.kind}-workspace` : ""}`}
      data-workspace-path={workspace?.path}
      data-route-focus={workspace ? "workspace" : "preserve"}
      tabIndex={-1}
    >
      {workspace && (
        <aside
          className="workspace-sidebar"
          aria-label={workspace.kind === "admin" ? "Shopthie Admin" : "Account workspace"}
        >
          <h2 className="workspace-navigation-title">
            {workspace.kind === "admin" ? "Shopthie Admin" : "Account"}
          </h2>
          {workspace.kind === "admin" ? (
            workspace.sidebar
          ) : (
            <>
              <WorkspaceNavigation
                label="Account sections"
                links={accountNavigation.map((link) => ({
                  ...link,
                  current: workspace.path === link.href ? "page" : undefined,
                }))}
              />
              <Link
                className="identity-text-link workspace-back-link"
                href="/shop"
                prefetch={false}
              >
                Back to the edit
              </Link>
            </>
          )}
        </aside>
      )}
      <div className="identity-layout">
        {!workspace && (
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
        )}
        <section className="identity-panel" aria-labelledby="identity-heading">
          {children}
        </section>
      </div>
      {!workspace && <RouteMotionReady />}
    </main>
  );
}
