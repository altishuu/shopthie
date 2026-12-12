import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { getStaffPageState } from "@/modules/staff/server";
import { readCatalogEditor } from "@/modules/product-catalog/server";
import { CatalogBulkManager } from "@/modules/product-catalog/bulk-manager";

export const metadata: Metadata = { title: "Catalog CSV", robots: { index: false, follow: false } };

async function BulkContent() {
  const staff = await getStaffPageState();
  if (staff.status === "guest") redirect("/login");
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status === "unavailable") return <p role="alert">Catalog CSV is temporarily unavailable.</p>;
  if (staff.status !== "ready" || staff.entry.role !== "owner")
    return <p role="alert">Catalog CSV is not available to this account.</p>;
  const products = await readCatalogEditor(staff);
  return products ? <CatalogBulkManager products={products} /> : <p role="alert">Catalog CSV is temporarily unavailable.</p>;
}

export default function CatalogBulkPage() {
  return (
    <IdentityShell>
      <p className="eyebrow">Owner tools</p>
      <h1 id="identity-heading">Catalog CSV</h1>
      <Suspense fallback={<p role="status">Checking catalog access…</p>}>
        <BulkContent />
      </Suspense>
      <nav className="identity-links" aria-label="Staff navigation">
        <Link href="/admin/products" prefetch={false}>Back to products</Link>
      </nav>
    </IdentityShell>
  );
}
