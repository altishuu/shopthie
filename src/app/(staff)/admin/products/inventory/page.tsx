import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff } from "@/modules/staff/workspace.server";
import { Inventory } from "@/modules/product-catalog/inventory-panel";

export const metadata: Metadata = { title: "Inventory", robots: { index: false, follow: false } };
async function Content() {
  const staff = await readWorkspaceStaff();
  if (staff.status === "guest") redirect("/login?next=/admin/products/inventory");
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status !== "ready")
    return <p role="alert">Inventory is not available to this account.</p>;
  return <Inventory actor={staff.entry} />;
}
export default function InventoryPage() {
  return (
    <AdminWorkspace path="/admin/products/inventory">
      <p className="eyebrow">Operations / Catalog</p>
      <h1 id="identity-heading">Inventory</h1>
      <Suspense fallback={<p role="status">Checking inventory access…</p>}>
        <Content />
        <RouteMotionReady />
      </Suspense>
      <div className="identity-links">
        <Link href="/admin/products" prefetch={false}>
          Back to products
        </Link>
      </div>
    </AdminWorkspace>
  );
}
