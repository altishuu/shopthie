import type { Metadata } from "next";
import { Suspense } from "react";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { FulfillmentContent } from "@/modules/fulfillment/content";

export const metadata: Metadata = {
  title: "Order detail",
  robots: { index: false, follow: false },
};
type Props = { params: Promise<{ id: string }> };
async function Detail({ params }: Props) {
  const { id } = await params;
  return (
    <AdminWorkspace path={`/admin/orders/${id}`}>
      <p className="eyebrow">Operations / Orders / Detail</p>
      <h1 id="identity-heading">Order detail</h1>
      <FulfillmentContent order={id} />
      <RouteMotionReady />
    </AdminWorkspace>
  );
}
export default function FulfillmentDetailPage({ params }: Props) {
  return (
    <Suspense fallback={<p role="status">Checking order access…</p>}>
      <Detail params={params} />
    </Suspense>
  );
}
