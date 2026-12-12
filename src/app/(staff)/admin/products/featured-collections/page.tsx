import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { getStaffPageState } from "@/modules/staff/server";
import { readFeaturedEditor } from "@/modules/product-catalog/featured-collections.server";
import { FeaturedCollectionsForm } from "@/modules/product-catalog/featured-collections-form";
import "./featured-collections.css";

export const metadata: Metadata = {
  title: "Featured collections",
  robots: { index: false, follow: false },
};

async function FeaturedCollectionsContent() {
  const staff = await getStaffPageState();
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
    <IdentityShell>
      <p className="eyebrow">Owner tools</p>
      <h1 id="identity-heading">Featured collections</h1>
      <Suspense fallback={<p role="status">Checking catalog access…</p>}>
        <FeaturedCollectionsContent />
      </Suspense>
      <nav className="identity-links" aria-label="Staff navigation">
        <Link href="/admin/products" prefetch={false}>
          Back to products
        </Link>
      </nav>
    </IdentityShell>
  );
}
