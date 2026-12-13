import "server-only";
import { getIdentity } from "@/modules/identity/server";
import type { IdentityState } from "@/modules/identity/types";
import { readStaffEntry } from "@/modules/staff/service";
import { createIdentityClient } from "@/platform/supabase/server";
import { readDraftAccess, type DraftAccess } from "./draft-access";
import { parseDraftPublish, parseDraftSave, readDraftRows, type DraftFailure } from "./drafts";
import { catalogMode } from "./server";

export async function getProductDraftAccess(identity?: IdentityState): Promise<DraftAccess> {
  const current = identity ?? (await getIdentity());
  if (current.status === "guest" || current.status === "mfa_required")
    return { status: current.status };
  if (catalogMode() !== "managed") return { status: "unavailable" };
  // Keep Owner entry on the established staff projection. Draft read/write RPCs independently require catalog.edit.
  if (current.status === "active" && current.actor.role === "owner") {
    const state = await readStaffEntry({
      identity: async () => current,
      read: async () => {
        const client = await createIdentityClient();
        const { data, error } = await client.rpc("shopthie_staff_entry");
        if (error) throw error;
        return data;
      },
    });
    return state.status === "ready"
      ? { status: "ready", canPublish: true }
      : { status: state.status };
  }
  return readDraftAccess(current, async () => {
    const client = await createIdentityClient();
    const { data, error } = await client.rpc("shopthie_catalog_draft_access");
    if (error) throw error;
    return data;
  });
}

export async function readProductDrafts(access: DraftAccess) {
  if (access.status !== "ready") return null;
  try {
    const client = await createIdentityClient();
    const { data, error } = await client.rpc("shopthie_catalog_drafts");
    return error ? null : readDraftRows(data);
  } catch {
    return null;
  }
}

export async function writeProductDraft(
  form: FormData,
  operation: "save" | "publish",
): Promise<{ status: "saved"; id: string } | { status: DraftFailure }> {
  const access = await getProductDraftAccess();
  if (access.status === "unavailable") return { status: "unavailable" };
  if (access.status !== "ready" || (operation === "publish" && !access.canPublish))
    return { status: "denied" };
  const draft =
    operation === "save" ? parseDraftSave(form, access.canPublish) : parseDraftPublish(form);
  if (!draft) return { status: "invalid" };
  try {
    const client = await createIdentityClient(true);
    const identity = { p_id: draft.id, p_revision: draft.revision };
    const { data, error } =
      "name" in draft
        ? await client.rpc("shopthie_catalog_draft_save", {
            ...identity,
            p_name: draft.name,
            p_description: draft.description,
            p_price_minor: draft.priceMinor,
            p_brand: draft.brand,
            p_category: draft.category,
            p_demo_stock: draft.demoStock,
          })
        : await client.rpc("shopthie_catalog_draft_publish", identity);
    if (error) return { status: error.code === "42501" ? "denied" : "unavailable" };
    if (data === "saved" || (operation === "save" && data === "unchanged"))
      return { status: "saved", id: draft.id };
    if (
      data === "invalid" ||
      data === "stale" ||
      (operation === "save" && data === "taken") ||
      (operation === "publish" && data === "incomplete")
    )
      return { status: data };
    return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}
