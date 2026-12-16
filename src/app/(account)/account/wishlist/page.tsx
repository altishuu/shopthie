import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { AccountWishlist } from "@/modules/wishlist/account-wishlist";
import { accountWishlistEnabled } from "@/modules/wishlist/server";
import "./wishlist.css";

export const metadata: Metadata = {
  title: "Account wishlist",
  robots: { index: false, follow: false },
};

export default function AccountWishlistPage() {
  if (!accountWishlistEnabled()) notFound();
  return (
    <IdentityShell workspace={{ kind: "account", path: "/account/wishlist" }}>
      <p className="eyebrow">Settings / Saved products</p>
      <h1 id="identity-heading" tabIndex={-1}>
        Account wishlist.
      </h1>
      <div className="settings-card">
        <AccountWishlist />
      </div>
      <noscript>
        <p className="identity-description">Enable JavaScript to manage your account wishlist.</p>
      </noscript>
      <div className="identity-links">
        <Link href="/account" prefetch={false}>
          Back to account
        </Link>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/wishlist">View in the shop</a>
      </div>
      <RouteMotionReady />
    </IdentityShell>
  );
}
