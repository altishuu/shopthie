import type { ReactNode } from "react";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { logoutAction } from "@/modules/identity/actions";
import { IdentityShell, WorkspaceNavigation } from "@/modules/identity/components/identity-shell";
import { adminTaskLinks } from "./workspace-tasks";
import { getAdminWorkspace } from "./workspace.server";
import { liveInventory } from "@/modules/product-catalog/server";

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
  const { staff, tasks } = await getAdminWorkspace();
  const detail: Record<string, { group: string; description: string }> = {
    "/admin/customers": {
      group: "Support",
      description: "Look up an exact username and review customer access.",
    },
    "/admin/audit": {
      group: "Oversight",
      description: "Trace customer lookups, access changes and profile requests.",
    },
    "/admin/staff": {
      group: "Access",
      description: "Manage Staff assignments, Admin access and individual permissions.",
    },
    "/admin/products": {
      group: "Catalog",
      description:
        staff.status === "ready" && staff.entry.role === "owner"
          ? "Review prices, edit product details and manage visibility."
          : "Open the product tools assigned to your account.",
    },
    "/admin/shifts": {
      group: "Team",
      description: "Schedule shifts, assign tasks and review attendance.",
    },
    "/admin/orders": {
      group: "Fulfillment",
      description: "Work assigned orders through delivery and record pay-on-delivery outcomes.",
    },
    "/admin/products/drafts": {
      group: "Catalog",
      description: "Prepare private drafts for Owner review.",
    },
  };
  return (
    <section className="operations-tools" aria-labelledby="operations-tools-heading">
      <h2 id="operations-tools-heading">Choose a task</h2>
      {tasks.length ? (
        <nav className="operations-task-grid" aria-label="Available staff tools">
          {tasks.map(({ href, label }) => (
            <Link
              className="operations-task"
              key={href}
              href={href}
              aria-label={label}
              prefetch={false}
            >
              <span className="operations-task-group">{detail[href].group}</span>
              <span className="operations-task-title">{label}</span>
              <span>{detail[href].description}</span>
              <ArrowUpRight size={18} aria-hidden="true" />
            </Link>
          ))}
        </nav>
      ) : (
        <p className="identity-description">No tools are available for this session.</p>
      )}
    </section>
  );
}

export function CatalogTools({ path }: { path: string }) {
  return (
    <nav className="catalog-tools" aria-label="Catalog tools">
      {path === "/admin/products" ? (
        <a href="#catalog-editor">Go to product editor</a>
      ) : (
        <Link href="/admin/products" prefetch={false}>
          Back to products
        </Link>
      )}
      {[
        ["drafts", "Product drafts"],
        ["featured-collections", "Featured collections"],
        ["bulk", "Catalog CSV"],
        ["history", "Catalog change history"],
        ...(liveInventory() ? [["inventory", "Inventory"]] : []),
      ].map(([slug, label]) => {
        const href = `/admin/products/${slug}`;
        return (
          <Link
            href={href}
            key={slug}
            aria-current={path === href ? "page" : undefined}
            prefetch={false}
          >
            {label}
          </Link>
        );
      })}
      {liveInventory() && (
        <Link href="/admin/procurement" prefetch={false}>
          Suppliers and receiving
        </Link>
      )}
    </nav>
  );
}

export async function AdminProductsReturn({ path }: { path: string }) {
  const { staff, tasks } = await getAdminWorkspace();
  if (
    staff.status !== "ready" ||
    staff.entry.role !== "owner" ||
    !tasks.some(({ href }) => href === "/admin/products")
  )
    return null;
  return <CatalogTools path={path} />;
}
