"use client";

import { useRef } from "react";
import { CatalogUnavailable } from "@/modules/product-catalog/catalog-notice";
import { useCommerce } from "@/providers/commerce-provider";
import { useStoreWishlist } from "@/modules/wishlist/store-wishlist";
import { ProductCard } from "@/components/catalog/product-card";
import { EmptyState } from "@/components/ui/empty-state";

export function WishlistContents() {
  const { products, catalogAvailable } = useCommerce();
  const { wishlist, local, unavailable, loading, retainedWishlist, account } = useStoreWishlist();
  const heading = useRef<HTMLHeadingElement>(null);
  const saved = products.filter((product) => wishlist.includes(product.id));
  return (
    <>
      <header className="page-heading">
        <p className="eyebrow">Good things can wait</p>
        <h1 ref={heading} tabIndex={-1}>
          Your wishlist.
        </h1>
        {!loading && !unavailable && (
          <p>{local ? "Saved in this browser." : "Saved to your account, across devices."}</p>
        )}
      </header>
      {!catalogAvailable ? (
        <CatalogUnavailable />
      ) : loading ? (
        <p className="loading-state" role="status">
          Restoring your wishlist…
        </p>
      ) : account?.view.status === "mfa_required" ? (
        // eslint-disable-next-line @next/next/no-html-link-for-pages
        <a className="text-link" data-no-transition href="/account/security">
          Verify to use saved items
        </a>
      ) : unavailable ? (
        <p className="demo-notice" role="status">
          Account saves are unavailable.{" "}
          <button className="text-link" type="button" onClick={account?.recheck}>
            Try again
          </button>
        </p>
      ) : saved.length ? (
        <>
          <p className="wishlist-count" role="status">
            {saved.length} saved {saved.length === 1 ? "product" : "products"}
          </p>
          {retainedWishlist && (
            <p className="demo-notice">Hidden items remain saved but are not shown.</p>
          )}
          <div className="product-grid">
            {saved.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                onWishlistRemoved={() => {
                  const target = heading.current;
                  if (
                    !target?.isConnected ||
                    target.closest('[hidden], [inert], [aria-hidden="true"], dialog:not([open])') ||
                    !target.getClientRects().length ||
                    document.querySelector("dialog[open]")
                  )
                    return;
                  const visibility = getComputedStyle(target).visibility;
                  if (visibility !== "hidden" && visibility !== "collapse")
                    target.focus({ preventScroll: true });
                }}
              />
            ))}
          </div>
        </>
      ) : (
        <EmptyState
          title="Keep something in mind."
          description={
            retainedWishlist
              ? "Hidden items are still saved in this browser and will reappear if restored."
              : local
                ? "Tap the heart on a product to save it here. Your wishlist stays in this browser."
                : "Tap a heart in the shop to save a product to your account."
          }
        />
      )}
    </>
  );
}
