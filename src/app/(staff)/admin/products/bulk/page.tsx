import type { Metadata } from "next";

import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminProductsReturn, AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff, readWorkspaceCatalog } from "@/modules/staff/workspace.server";
import { CatalogBulkManager } from "@/modules/product-catalog/bulk-manager";

export const metadata: Metadata = { title: "Catalog CSV", robots: { index: false, follow: false } };

async function BulkContent() {
  const staff = await readWorkspaceStaff();
  if (staff.status === "guest") redirect("/login");
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status === "unavailable")
    return <p role="alert">Catalog CSV is temporarily unavailable.</p>;
  if (staff.status !== "ready" || staff.entry.role !== "owner")
    return <p role="alert">Catalog CSV is not available to this account.</p>;
  const products = await readWorkspaceCatalog(staff);
  return products ? (
    <CatalogBulkManager products={products} />
  ) : (
    <p role="alert">Catalog CSV is temporarily unavailable.</p>
  );
}

export default function CatalogBulkPage() {
  return (
    <AdminWorkspace path="/admin/products/bulk">
      <p className="eyebrow">Owner tools</p>
      <h1 id="identity-heading">Catalog CSV</h1>
      <Suspense fallback={<p role="status">Checking catalog access…</p>}>
        <BulkContent />
        <AdminProductsReturn path="/admin/products/bulk" />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
