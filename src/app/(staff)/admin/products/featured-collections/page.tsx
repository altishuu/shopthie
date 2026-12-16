import type { Metadata } from "next";

import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminProductsReturn, AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff } from "@/modules/staff/workspace.server";
import { readFeaturedEditor } from "@/modules/product-catalog/featured-collections.server";
import { FeaturedCollectionsForm } from "@/modules/product-catalog/featured-collections-form";
import "./featured-collections.css";

export const metadata: Metadata = {
  title: "Featured collections",
  robots: { index: false, follow: false },
};

async function FeaturedCollectionsContent() {
  const staff = await readWorkspaceStaff();
  if (staff.status === "guest") redirect("/login");
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status === "unavailable")
    return <p role="alert">Featured collection settings are temporarily unavailable.</p>;
  if (staff.status !== "ready" || staff.entry.role !== "owner")
    return <p role="alert">Featured collection settings are not available to this account.</p>;
  const settings = await readFeaturedEditor(staff);
  return settings ? (
    <>
      <p className="identity-description">
        Choose which existing collections appear on the home page and in what order. Choose None to
        leave a position empty. Choosing a collection already in the list swaps the two positions.
        Collections without visible products won’t be featured. Category and product links stay the
        same.
      </p>
      <FeaturedCollectionsForm settings={settings} />
    </>
  ) : (
    <p role="alert">Featured collection settings are temporarily unavailable.</p>
  );
}

export default function FeaturedCollectionsPage() {
  return (
    <AdminWorkspace path="/admin/products/featured-collections">
      <p className="eyebrow">Owner tools</p>
      <h1 id="identity-heading">Featured collections</h1>
      <Suspense fallback={<p role="status">Checking catalog access…</p>}>
        <FeaturedCollectionsContent />
        <AdminProductsReturn path="/admin/products/featured-collections" />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
