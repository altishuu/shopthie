import { validProductSlug } from "./catalog-product-identity.ts";

export const COMMERCE_STORAGE_KEY = "shopthie-commerce-v1";

/** Read only the local wishlist. Import eligibility still comes from the account snapshot. */
export function readBrowserWishlist(raw: string | null): string[] {
  try {
    const data = JSON.parse(raw ?? "null");
    if (data?.version !== 1 || !Array.isArray(data.cart) || !Array.isArray(data.wishlist)) return [];
    return [...new Set<string>(data.wishlist.filter(validProductSlug))];
  } catch {
    return [];
  }
}
