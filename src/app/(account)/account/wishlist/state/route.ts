import { readStorefrontCatalog } from "@/modules/product-catalog/server";
import { readAccountWishlist } from "@/modules/wishlist/server";

export async function GET() {
  const state = await readAccountWishlist();
  // Only send current, public product summaries after the account read succeeds.
  const body =
    state.status === "ready"
      ? {
          ...state,
          products:
            (await readStorefrontCatalog())?.map(({ id, name, slug }) => ({ id, name, slug })) ??
            null,
        }
      : state;
  return Response.json(body, {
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
