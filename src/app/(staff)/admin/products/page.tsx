import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { getStaffPageState } from "@/modules/staff/server";
import { readCatalogEditor } from "@/modules/product-catalog/server";
import { CatalogEditor } from "@/modules/product-catalog/catalog-editor";
import { CatalogOverview } from "@/modules/product-catalog/catalog-overview";

export const metadata: Metadata = { title: "Products", robots: { index: false, follow: false } };

async function ProductEditorContent() {
  const staff = await getStaffPageState();
  if (staff.status === "guest") redirect("/login");
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status === "unavailable")
    return <p role="alert">Catalog editing is temporarily unavailable.</p>;
  if (staff.status !== "ready" || staff.entry.role !== "owner")
    return <p role="alert">Catalog editing is not available to this account.</p>;
  const products = await readCatalogEditor(staff);
  return products ? (
    <>
      <CatalogOverview products={products} />
      <nav className="identity-links" aria-label="Additional catalog tools">
        <Link href="/admin/products/drafts" prefetch={false}>
          Product drafts
        </Link>
        <Link href="/admin/products/featured-collections" prefetch={false}>
          Featured collections
        </Link>
        <Link href="/admin/products/bulk" prefetch={false}>
          Catalog CSV
        </Link>
      </nav>
      <h2 id="catalog-editor" tabIndex={-1}>
        Product editor
      </h2>
      <p className="identity-description">
        Edit an existing product’s name, description and USD display price, or hide and restore it.
      </p>
      <CatalogEditor products={products} />
    </>
  ) : (
    <p role="alert">Catalog editing is temporarily unavailable.</p>
  );
}

export default function AdminProductsPage() {
  return (
    <IdentityShell>
      <p className="eyebrow">Owner tools</p>
      <h1 id="identity-heading">Products</h1>
      <Suspense fallback={<p role="status">Checking catalog access…</p>}>
        <ProductEditorContent />
      </Suspense>
      <nav className="identity-links" aria-label="Staff navigation">
        <Link href="/admin" prefetch={false}>
          Back to staff tools
        </Link>
      </nav>
    </IdentityShell>
  );
}
