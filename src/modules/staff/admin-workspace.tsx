import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import { logoutAction } from "@/modules/identity/actions";
import { IdentityShell, WorkspaceNavigation } from "@/modules/identity/components/identity-shell";
import { adminTaskLinks } from "./workspace-tasks";
import { getAdminWorkspace } from "./workspace.server";

async function AdminNavigation({ path }: { path: string }) {
  const { staff, tasks } = await getAdminWorkspace();
  if (staff.status === "guest") return null;
  return (
    <>
      <WorkspaceNavigation label="Admin tasks" links={adminTaskLinks(path, tasks)} />
      <nav className="workspace-utilities" aria-label="Admin utilities">
        <Link href="/account" prefetch={false}>
          Account
        </Link>
        <Link href="/account/security" prefetch={false}>
          Account security
        </Link>
        <Link href="/shop" prefetch={false}>
          Back to the edit
        </Link>
        <form action={logoutAction}>
          <button className="identity-button" type="submit">
            Sign out
          </button>
        </form>
      </nav>
    </>
  );
}

// Render this from each page, never from a persistent layout.
export function AdminWorkspace({ path, children }: { path: string; children: ReactNode }) {
  return (
    <IdentityShell
      workspace={{
        kind: "admin",
        path,
        sidebar: (
          <Suspense fallback={null}>
            <AdminNavigation path={path} />
          </Suspense>
        ),
      }}
    >
      {children}
    </IdentityShell>
  );
}

export async function AdminOverviewTasks() {
  const { tasks } = await getAdminWorkspace();
  if (!tasks.length) return null;
  return (
    <nav className="identity-links" aria-label="Available staff tools">
      {tasks.map(({ href, label }) => (
        <Link key={href} href={href} prefetch={false}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export async function AdminProductsReturn() {
  const { tasks } = await getAdminWorkspace();
  if (!tasks.some(({ href }) => href === "/admin/products")) return null;
  return (
    <Link className="identity-text-link" href="/admin/products" prefetch={false}>
      Back to products
    </Link>
  );
}
