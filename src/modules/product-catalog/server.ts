import "server-only";
import { connection } from "next/server";
import { readBackendConfig } from "@/platform/config/backend";
import { createIdentityClient } from "@/platform/supabase/server";
import { getStaffPageState } from "@/modules/staff/server";
import type { StaffPageState } from "@/modules/staff/types";
import {
  applyCatalog,
  parseEdit,
  readCatalogRows,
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

export async function readPublicCatalog() {
  if (catalogMode() !== "managed") return null;
  await connection();
  const config = readBackendConfig(process.env);
  if (config.status !== "configured") return null;
  try {
    // No cookie, bearer session, staff call, or service credential is used for guest reads.
    const response = await fetch(new URL("/rest/v1/rpc/shopthie_catalog_public", config.url), {
      headers: { apikey: config.publishableKey, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const rows = readCatalogRows(await response.json(), false);
    return rows ? applyCatalog(rows) : null;
  } catch {
    return null;
  }
}

export async function readCatalogEditor(staff: StaffPageState): Promise<CatalogEditorRow[] | null> {
  if (staff.status !== "ready" || staff.entry.role !== "owner" || catalogMode() !== "managed")
    return null;
  try {
    const client = await createIdentityClient();
    const { data, error } = await client.rpc("shopthie_catalog_editor");
    return error ? null : readCatalogRows(data, true);
  } catch {
    return null;
  }
}

export async function updateCatalogProduct(form: FormData): Promise<CatalogSaveResult> {
  if (catalogMode() !== "managed") return "unavailable";
  const staff = await getStaffPageState();
  if (staff.status === "unavailable") return "unavailable";
  if (staff.status !== "ready" || staff.entry.role !== "owner") return "denied";
  const edit = parseEdit(form);
  if (!edit) return "invalid";
  try {
    const client = await createIdentityClient(true);
    const { data, error } = await client.rpc("shopthie_catalog_update", {
      p_id: edit.id,
      p_revision: edit.revision,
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
