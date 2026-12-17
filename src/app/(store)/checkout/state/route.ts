import { readOrders } from "@/modules/orders/server";
export async function GET() {
  const view = await readOrders();
  return Response.json(view, {
    status:
      view.status === "ready"
        ? 200
        : view.status === "guest"
          ? 401
          : view.status === "denied"
            ? 403
            : 503,
    headers: {
      "Cache-Control": "private, no-store, max-age=0, must-revalidate",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
