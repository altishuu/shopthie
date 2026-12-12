"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import "@/app/identity.css";

const accountNavigation = [
  { href: "/account", label: "Overview", exact: true },
  { href: "/account/profile", label: "Profile" },
  { href: "/account/addresses", label: "Saved addresses" },
  { href: "/account/security", label: "Security" },
] as const;

const adminNavigation = [
  { href: "/admin", label: "Overview", exact: true },
  { href: "/admin/customers", label: "Customers" },
  { href: "/admin/audit", label: "Audit history" },
  { href: "/admin/staff", label: "Staff management" },
  { href: "/admin/products", label: "Products" },
] as const;

function isCurrent(pathname: string, href: string, exact?: boolean) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

function WorkspaceNavigation({ kind, pathname }: { kind: "account" | "admin"; pathname: string }) {
  const links = kind === "account" ? accountNavigation : adminNavigation;
  return (
    <nav
      className="workspace-navigation"
      aria-label={kind === "account" ? "Account sections" : "Admin tasks"}
    >
      <p className="workspace-navigation-title">
        {kind === "account" ? "Account" : "Shopthie Admin"}
      </p>
      <ul>
        {links.map((link) => {
          const current = isCurrent(pathname, link.href, "exact" in link ? link.exact : undefined);
          return (
            <li key={link.href}>
              <Link href={link.href} aria-current={current ? "page" : undefined} prefetch={false}>
                {link.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <Link className="workspace-back-link" href="/shop" prefetch={false}>
        Back to the edit
      </Link>
    </nav>
  );
}

export function IdentityShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const kind =
    pathname === "/account" || pathname.startsWith("/account/")
      ? "account"
      : pathname === "/admin" || pathname.startsWith("/admin/")
        ? "admin"
        : null;

  useEffect(() => {
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <main
      id="main"
      className={`identity-page container${kind ? ` ${kind}-workspace` : ""}`}
      tabIndex={-1}
    >
      {kind ? <WorkspaceNavigation kind={kind} pathname={pathname} /> : null}
      <div className="identity-layout">
        {!kind ? (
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
        ) : null}
        <section className="identity-panel" aria-labelledby="identity-heading">
          {kind === "admin" ? <p className="workspace-heading">Shopthie Admin</p> : null}
          {children}
        </section>
      </div>
      <RouteMotionReady />
    </main>
  );
}
