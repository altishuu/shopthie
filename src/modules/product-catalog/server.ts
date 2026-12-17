import "server-only";
import { cache } from "react";
import { connection } from "next/server";
import { products } from "@/data/products";
import { readBackendConfig } from "@/platform/config/backend";
import { createIdentityClient } from "@/platform/supabase/server";
import { getStaffPageState } from "@/modules/staff/server";
import type { StaffPageState } from "@/modules/staff/types";
import {
  applyCatalog,
  parseEdit,
  parseSpecificationEdit,
  parseVisibility,
  readCatalogRows,
  readInventorySnapshot,
  type CatalogEditorRow,
  type CatalogSaveResult,
} from "./service";

export function catalogMode() {
  const mode = process.env.SHOPTHIE_CATALOG_MODE;
  return mode === undefined || mode === "fixture"
    ? "fixture"
    : mode === "managed"
      ? "managed"
      : "invalid";
}

export function liveInventory() {
  return catalogMode() === "managed" && process.env.SHOPTHIE_INVENTORY_MODE === "live";
}

// Share one snapshot per request across the layout, update slot, and page checks.
export const readStorefrontCatalog = cache(async () => {
  const mode = catalogMode();
  if (mode === "fixture") return products;
  if (mode !== "managed") return null;
  await connection();
  const config = readBackendConfig(process.env);
  if (config.status !== "configured") return null;
  try {
    // No cookie, bearer session, staff call, or service credential is used for guest reads.
    const rpc = liveInventory() ? "shopthie_inventory_snapshot" : "shopthie_catalog_snapshot_v3";
    const response = await fetch(new URL(`/rest/v1/rpc/${rpc}`, config.url), {
      headers: { apikey: config.publishableKey, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    if (liveInventory())
      return readInventorySnapshot(await response.json(), process.env.SHOPTHIE_ORDERS === "1");
    const rows = readCatalogRows(await response.json(), false, true);
    return rows ? applyCatalog(rows) : null;
  } catch {
    return null;
  }
});

export async function readCatalogEditor(staff: StaffPageState): Promise<CatalogEditorRow[] | null> {
  if (staff.status !== "ready" || staff.entry.role !== "owner" || catalogMode() !== "managed")
    return null;
  try {
    const client = await createIdentityClient();
    const { data, error } = await client.rpc("shopthie_catalog_editor_v3");
    return error ? null : readCatalogRows(data, true, true);
  } catch {
    return null;
  }
}

export async function updateCatalogProduct(
  form: FormData,
  operation: "display" | "visibility" | "specifications",
): Promise<CatalogSaveResult> {
  if (catalogMode() !== "managed") return "unavailable";
  const staff = await getStaffPageState();
  if (staff.status === "unavailable") return "unavailable";
  if (staff.status !== "ready" || staff.entry.role !== "owner") return "denied";
  const edit =
    operation === "display"
      ? parseEdit(form, true)
      : operation === "visibility"
        ? parseVisibility(form, true)
        : parseSpecificationEdit(form);
  if (!edit) return "invalid";
  try {
    const client = await createIdentityClient(true);
    const identity = { p_id: edit.id, p_revision: edit.revision };
    const { data, error } =
      "hidden" in edit
        ? await client.rpc("shopthie_catalog_set_visibility", {
            ...identity,
            p_hidden: edit.hidden,
          })
        : "omittedSpecs" in edit
          ? await client.rpc("shopthie_catalog_set_specs", {
              ...identity,
              p_omitted: edit.omittedSpecs,
            })
          : await client.rpc("shopthie_catalog_update", {
              ...identity,
              p_name: edit.name,
              p_description: edit.description,
              p_price_minor: edit.priceMinor,
            });
    if (error) return error.code === "42501" ? "denied" : "unavailable";
    if (data === "saved" || data === "unchanged" || data === "invalid" || data === "stale")
      return data;
    return "unavailable";
  } catch {
    return "unavailable";
  }
}
