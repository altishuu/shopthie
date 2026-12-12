import "server-only";
import { getStaffPageState } from "@/modules/staff/server";
import type { StaffPageState } from "@/modules/staff/types";
import { createIdentityClient } from "@/platform/supabase/server";
import { parseDraftPublish, parseDraftSave, readDraftRows, type DraftFailure } from "./drafts";
import { catalogMode } from "./server";

export async function readProductDrafts(staff: StaffPageState) {
  if (catalogMode() !== "managed" || staff.status !== "ready" || staff.entry.role !== "owner")
    return null;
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
  if (catalogMode() !== "managed") return { status: "unavailable" };
  const staff = await getStaffPageState();
  if (staff.status === "unavailable") return { status: "unavailable" };
  if (staff.status !== "ready" || staff.entry.role !== "owner") return { status: "denied" };
  const draft = operation === "save" ? parseDraftSave(form) : parseDraftPublish(form);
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
