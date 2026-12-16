"use client";

import { useCallback, useLayoutEffect, useState } from "react";
import { Heart } from "lucide-react";
import type { Product } from "@/types/product";
import { useStoreWishlist } from "@/modules/wishlist/store-wishlist";
import { useMotionReady } from "@/providers/motion-ready";

export function WishlistButton({
  product,
  compact = false,
  onRemoved,
}: {
  product: Product;
  compact?: boolean;
  onRemoved?: () => void;
}) {
  const { account, wishlist, loading, unavailable, toggle } = useStoreWishlist();
  const motionReady = useMotionReady();
  const saved = wishlist.includes(product.id);
  const [pop, setPop] = useState(false);
  // Activity retains state but disconnects layout effects on hide. Clear the
  // pop before restoring the route, even if the SVG misses animationcancel.
  useLayoutEffect(() => () => setPop(false), []);

  const heartRef = useCallback((heart: SVGSVGElement | null) => {
    if (!heart) return;
    // A media-query cancellation does not emit animationend.
    const cancel = (event: AnimationEvent) => {
      if (event.animationName === "storefront-save-pop") setPop(false);
    };
    heart.addEventListener("animationcancel", cancel);
    return () => heart.removeEventListener("animationcancel", cancel);
  }, []);
  // A synced removal can hide the heart animation without a local completion.
  if (!saved && pop) setPop(false);

  return (
    <button
      className={compact ? "icon-button wishlist-toggle" : "save-product"}
      disabled={loading || unavailable || !motionReady}
      aria-disabled={account?.pending || undefined}
      aria-pressed={saved}
      aria-label={
        unavailable
          ? `Saving ${product.name} is unavailable`
          : saved
            ? `Remove ${product.name} from wishlist`
            : `Save ${product.name}`
      }
      onClick={() => {
        const focusBeforeRemove = document.activeElement;
        toggle(product.id, (isSaved) => {
          setPop(
            isSaved && !!window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches,
          );
          if (isSaved) return;
          const focused = document.activeElement;
          if (focused && focused !== document.body && focused !== focusBeforeRemove) return;
          onRemoved?.();
        });
      }}
    >
      <Heart
        ref={pop ? heartRef : undefined}
        size={compact ? 18 : 17}
        fill={saved ? "currentColor" : "none"}
        className={saved && pop ? "wishlist-heart-pop" : undefined}
        onAnimationEnd={() => setPop(false)}
        aria-hidden="true"
      />
      {!compact &&
        (unavailable
          ? "Account saves unavailable"
          : saved
            ? "Saved to wishlist"
            : "Save for later")}
    </button>
  );
}
