import "server-only";
import { getIdentity } from "@/modules/identity/server";
import { catalogMode } from "@/modules/product-catalog/server";
import { createIdentityClient } from "@/platform/supabase/server";
import { readSnapshot, type WishlistRead } from "./model";

export function accountWishlistEnabled() {
  return process.env.SHOPTHIE_ACCOUNT_WISHLIST === "1" && catalogMode() === "managed";
}

export async function wishlistAccess() {
  if (!accountWishlistEnabled()) return "unavailable";
  const identity = await getIdentity();
  switch (identity.status) {
    case "active":
      return identity.actor.role === "customer" ? "ready" : "denied";
    case "guest":
    case "mfa_required":
    case "unavailable":
      return identity.status;
    default:
      return "denied";
  }
}

export async function readAccountWishlist(): Promise<WishlistRead> {
  const status = await wishlistAccess();
  if (status !== "ready") return { status };
  try {
    const client = await createIdentityClient();
    const { data, error } = await client.rpc("shopthie_wishlist_read");
    if (error?.code === "42501") return { status: "denied" };
    const snapshot = !error && readSnapshot(data);
    if (snapshot) return { status: "ready", snapshot };
  } catch {
    // Do not expose provider details.
  }
  return { status: "unavailable" };
}
