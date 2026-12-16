import type { Metadata } from "next";

import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff, readWorkspaceCatalog } from "@/modules/staff/workspace.server";
import { CatalogEditor } from "@/modules/product-catalog/catalog-editor";
import { CatalogOverview } from "@/modules/product-catalog/catalog-overview";
import { ScopedProducts } from "@/modules/work/scoped-products";

export const metadata: Metadata = { title: "Products", robots: { index: false, follow: false } };

async function ProductEditorContent() {
  const staff = await readWorkspaceStaff();
  if (staff.status === "guest") redirect("/login");
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status === "unavailable")
    return <p role="alert">Catalog editing is temporarily unavailable.</p>;
  if (staff.status === "ready" && staff.entry.role === "admin") return <ScopedProducts />;
  if (staff.status !== "ready" || staff.entry.role !== "owner")
    return <p role="alert">Catalog editing is not available to this account.</p>;
  const products = await readWorkspaceCatalog(staff);
  return products ? (
    <>
      <CatalogOverview products={products} />

      <h2 id="catalog-editor" tabIndex={-1}>
        Product editor
      </h2>
      <p className="identity-description">
        Each section saves separately. Switching products discards unsaved edits.
      </p>
      <CatalogEditor products={products} />
    </>
  ) : (
    <p role="alert">Catalog editing is temporarily unavailable.</p>
  );
}

export default function AdminProductsPage() {
  return (
    <AdminWorkspace path="/admin/products">
      <p className="eyebrow">Operations / Catalog</p>
      <h1 id="identity-heading">Products</h1>
      <Suspense fallback={<p role="status">Checking catalog access…</p>}>
        <ProductEditorContent />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
