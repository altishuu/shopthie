"use server";

import { createIdentityClient } from "@/platform/supabase/server";
import { readIntent, type WishlistResult } from "./model";
import { wishlistAccess } from "./server";

export async function changeWishlistAction(
  session: string,
  revision: number,
  operation: string,
  ids: string[],
): Promise<WishlistResult> {
  const intent = readIntent(session, revision, operation, ids);
  if (!intent) return "unavailable";
  const access = await wishlistAccess();
  if (access !== "ready") return access === "unavailable" ? access : "denied";
  try {
    const client = await createIdentityClient(true);
    const { data, error } = await client.rpc("shopthie_wishlist_change", {
      p_session: intent.session,
      p_revision: intent.revision,
      p_op: intent.op,
      p_ids: intent.ids,
    });
    if (error?.code === "42501") return "denied";
    if (!error && (data === "saved" || data === "stale" || data === "unchanged")) return data;
  } catch {
    // The client can read again, but never automatically retries a mutation.
  }
  return "unavailable";
}
