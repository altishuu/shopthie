"use client";

import { useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { Product } from "@/types/product";
import { formatMoney } from "@/lib/money";
import { optionLimit } from "@/lib/cart";
import { gsap, useGSAP, motion } from "@/lib/gsap";
import { QuantityControl } from "@/components/ui/quantity-control";
import { WishlistButton } from "@/components/product/wishlist-button";
import { useCommerce } from "@/providers/commerce-provider";
import { useMotionReady } from "@/providers/motion-ready";

export function ProductOptions({ product }: { product: Product }) {
  const { state, ready: storeReady, addItem, orders } = useCommerce();
  const motionReady = useMotionReady();
  const ready = storeReady && motionReady;
  const [variantId, setVariantId] = useState(product.variants[0].id);
  const [quantity, setQuantity] = useState(1);
  const feedback = useRef<gsap.core.Tween | null>(null);
  const feedbackTarget = useRef<HTMLElement | null>(null);
  const variant = product.variants.find((item) => item.id === variantId)!;
  const inBag =
    state.cart.find((line) => line.productId === product.id && line.variantId === variantId)
      ?.quantity || 0;
  const live = variant.availableStock !== undefined;
  const remaining = Math.max(0, optionLimit(variant) - inBag);

  const resetFeedback = () => {
    feedback.current?.kill();
    feedback.current = null;
    if (feedbackTarget.current) gsap.set(feedbackTarget.current, { clearProps: "transform" });
    feedbackTarget.current = null;
  };

  useGSAP(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    media.addEventListener("change", resetFeedback);
    return () => {
      media.removeEventListener("change", resetFeedback);
      resetFeedback();
    };
  });

  const acknowledge = (target: HTMLElement) => {
    resetFeedback();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    feedbackTarget.current = target;
    feedback.current = gsap.fromTo(
      target,
      { scale: 0.985 },
      {
        scale: 1,
        duration: motion.duration.feedback,
        ease: motion.ease.control,
        overwrite: true,
        clearProps: "transform",
      },
    );
  };

  return (
    <div className="product-options" aria-busy={!ready}>
      <p className="detail-price" data-unit-price={product.priceMinor}>
        {formatMoney(product.priceMinor)}
        <span>
          {orders ? "Price" : "Demo price"} · {product.currency}
        </span>
      </p>
      <label className="field-label" htmlFor={`option-${product.id}`}>
        Choose your option
      </label>
      <select
        id={`option-${product.id}`}
        aria-label="Product option"
        disabled={!ready}
        value={variantId}
        onChange={(event) => {
          setVariantId(event.currentTarget.value);
          setQuantity(1);
          acknowledge(event.currentTarget);
        }}
      >
        {product.variants.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
            {optionLimit(item) === 0 ? (live ? " — out of stock" : " — unavailable in demo") : ""}
          </option>
        ))}
      </select>
      <p className="option-note">
        {product.specificationSources.length > 0
          ? "Options are limited to verified configurations. Photographs show the documented finish; storage does not change the exterior image."
          : "Standard is the only option for this product."}
      </p>
      <div className="purchase-row">
        <QuantityControl
          value={Math.min(quantity, remaining || 1)}
          max={remaining || 1}
          onChange={setQuantity}
          disabled={!ready || remaining === 0}
        />
        <button
          className="pill-link add-button"
          disabled={!ready || remaining === 0}
          onClick={() => addItem(product.id, variant.id, Math.min(quantity, remaining))}
        >
          {" "}
          {remaining > 0
            ? "Add to bag"
            : !live
              ? "Demo limit reached"
              : variant.availableStock === 0
                ? "Out of stock"
                : "Bag limit reached"}
          <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
      <WishlistButton product={product} />
      <p className="demo-stock">
        {ready
          ? live
            ? `You can add up to ${remaining} more. Limit five per option.`
            : `${remaining} remaining in this demo option`
          : "Restoring your saved bag…"}
      </p>
      <p className="demo-notice">
        {live
          ? "Availability can change. Adding an item does not reserve it."
          : "Prices and stock are simulated, including older models."}{" "}
        {orders
          ? "Confirm the price at checkout and pay on delivery."
          : "No order or payment will be processed. Demo price is the same across the listed options."}
      </p>
    </div>
  );
}
