import type { Metadata } from "next";

import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { WishlistContents } from "@/components/catalog/wishlist-contents";
import { wishlistPath } from "@/modules/wishlist/model";
import { accountWishlistEnabled } from "@/modules/wishlist/server";

export const metadata: Metadata = { title: "Your wishlist" };
export default function WishlistPage() {
  return (
    <main id="main" className="interior-page container" tabIndex={-1}>
      <WishlistContents />
      {accountWishlistEnabled() && (
        <p className="demo-notice">
          Manage saves or import a browser list in settings.{" "}
          <a href={wishlistPath} data-no-transition>
            Account wishlist
          </a>
        </p>
      )}
      <RouteMotionReady heading={false} />
    </main>
  );
}
