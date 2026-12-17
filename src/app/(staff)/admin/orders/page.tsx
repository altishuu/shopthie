import type { Metadata } from "next";
import { Suspense } from "react";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { FulfillmentContent } from "@/modules/fulfillment/content";

export const metadata: Metadata = {
  title: "Order fulfillment",
  robots: { index: false, follow: false },
};
type Props = { searchParams: Promise<{ page?: string | string[] }> };
async function Queue({ searchParams }: Props) {
  const { page } = await searchParams;
  const index = typeof page === "string" && /^\d{1,9}$/.test(page) ? Number(page) : 0;
  return <FulfillmentContent page={index} />;
}
export default function FulfillmentPage(props: Props) {
  return (
    <AdminWorkspace path="/admin/orders">
      <p className="eyebrow">Operations / Orders</p>
      <h1 id="identity-heading">Order fulfillment</h1>
      <p className="identity-description">
        Review assigned orders, move them through delivery, and record pay-on-delivery outcomes.
      </p>
      <Suspense fallback={<p role="status">Checking fulfillment access…</p>}>
        <Queue searchParams={props.searchParams} />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
