import type { Metadata } from "next";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { CheckoutContents } from "@/components/cart/checkout-contents";
import { CustomerCheckout } from "@/modules/orders/customer-checkout";
import { ordersEnabled } from "@/modules/orders/server";

export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };
export default function CheckoutPage() {
  return (
    <main id="main" className="interior-page container" tabIndex={-1}>
      {ordersEnabled() ? <CustomerCheckout /> : <CheckoutContents />}
      <RouteMotionReady heading={false} />
    </main>
  );
}
