import { readAccountWishlist } from "@/modules/wishlist/server";

export async function GET() {
  const state = await readAccountWishlist();
  return Response.json(state, {
    status:
      state.status === "ready"
        ? 200
        : state.status === "guest"
          ? 401
          : state.status === "unavailable"
            ? 503
            : 403,
    headers: {
      "Cache-Control": "private, no-store, max-age=0, must-revalidate",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
