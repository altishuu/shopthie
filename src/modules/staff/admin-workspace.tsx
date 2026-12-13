import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { logoutAction } from "@/modules/identity/actions";
import { IdentityShell, WorkspaceNavigation } from "@/modules/identity/components/identity-shell";
import { adminTaskLinks } from "./workspace-tasks";
import { getAdminWorkspace } from "./workspace.server";

async function AdminNavigation({ path }: { path: string }) {
  const { staff, tasks } = await getAdminWorkspace();
  if (staff.status === "guest") return null;
  return <WorkspaceNavigation label="Admin tasks" links={adminTaskLinks(path, tasks)} />;
}

function AdminUtilities() {
  return (
      <nav className="workspace-utilities" aria-label="Admin utilities">
        <Link href="/account" prefetch={false}>
          Account
        </Link>
        <Link href="/account/security" prefetch={false}>
          Account security
        </Link>

        <form action={logoutAction}>
          <button className="identity-button" type="submit">
            Sign out
          </button>
        </form>
      </nav>
  );
}

// Render this from each page, never from a persistent layout.
export function AdminWorkspace({ path, children }: { path: string; children: ReactNode }) {
  return (
    <IdentityShell
      workspace={{
        kind: "admin",
        path,
        utilities: <AdminUtilities />,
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
  const detail: Record<string, { group: string; description: string }> = {
    "/admin/customers": { group: "Support", description: "Find a customer by exact username to handle an account request." },
    "/admin/audit": { group: "Oversight", description: "Review recorded operational events within your access scope." },
    "/admin/staff": { group: "Access", description: "Manage Admin access with recent authenticator verification." },
    "/admin/products": { group: "Catalog", description: "Edit products, review drafts and manage storefront visibility." },
    "/admin/products/drafts": { group: "Catalog", description: "Create and edit drafts under your catalog grant." },
  };
  return (
    <section className="operations-tools" aria-labelledby="operations-tools-heading">
      <h2 id="operations-tools-heading">Available tools</h2>
      {tasks.length ? (
        <nav className="operations-task-grid" aria-label="Available staff tools">
          {tasks.map(({ href, label }) => (
            <Link className="operations-task" key={href} href={href} aria-label={label} prefetch={false}>
              <span className="operations-task-group">{detail[href].group}</span>
              <span className="operations-task-title">{label}<ArrowUpRight size={18} aria-hidden="true" /></span>
              <span>{detail[href].description}</span>
            </Link>
          ))}
        </nav>
      ) : <p className="identity-description">No tools are available for this session.</p>}
    </section>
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
