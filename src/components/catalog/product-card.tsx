"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { Product } from "@/types/product";
import { formatMoney } from "@/lib/money";
import { useCommerce } from "@/providers/commerce-provider";
import { useMotionReady } from "@/providers/motion-ready";
import { WishlistButton } from "@/components/product/wishlist-button";

export function ProductCard({
  product,
  onWishlistRemoved,
}: {
  product: Product;
  onWishlistRemoved?: () => void;
}) {
  const { ready: storeReady, openQuickView, orders } = useCommerce();
  const motionReady = useMotionReady();
  const ready = storeReady && motionReady;
  const image = product.images[0];
  return (
    <article
      className={`product-card ${product.category === "headphones" && product.brand === "Apple" ? "product-card-dark" : ""}`}
      data-product-card={product.slug}
    >
      <div className="product-card-visual">
        <Link
          href={`/products/${product.slug}`}
          className="product-image-link"
          aria-label={`View ${product.name}`}
        >
          <Image
            src={image.src}
            alt={image.alt}
            fill
            sizes="(max-width: 600px) 90vw, (max-width: 1100px) 44vw, 30vw"
          />
        </Link>
        <span className="product-brand">{product.brand}</span>
        <WishlistButton product={product} compact onRemoved={onWishlistRemoved} />
        <button
          className="quick-view-button"
          disabled={!ready}
          onClick={() => openQuickView(product.id)}
          aria-label={`Quick view ${product.name}`}
        >
          Quick view <ArrowUpRight size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="product-card-meta">
        <div>
          <p className="product-category">{product.category}</p>
          <h2>
            <Link href={`/products/${product.slug}`}>{product.name}</Link>
          </h2>
        </div>
        <div className="product-price" data-price-minor={product.priceMinor}>
          {formatMoney(product.priceMinor)}
          <span>{orders ? "USD" : "Demo price"}</span>
        </div>
      </div>
    </article>
  );
}
