import "server-only";
import { connection } from "next/server";
import { getStaffPageState } from "@/modules/staff/server";
import type { StaffPageState } from "@/modules/staff/types";
import { readBackendConfig } from "@/platform/config/backend";
import { createIdentityClient } from "@/platform/supabase/server";
import { catalogMode } from "./server";
import type { CatalogSaveResult } from "./service";
import {
  defaultFeaturedCollections,
  parseFeaturedEdit,
  readFeaturedOrder,
  readFeaturedSettings,
} from "./featured-collections";

export async function readStorefrontFeaturedCollections() {
  const mode = catalogMode();
  if (mode === "fixture") return defaultFeaturedCollections;
  if (mode !== "managed") return null;
  await connection();
  const config = readBackendConfig(process.env);
  if (config.status !== "configured") return null;
  try {
    const response = await fetch(
      new URL("/rest/v1/rpc/shopthie_featured_collections", config.url),
      {
        headers: { apikey: config.publishableKey, accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      },
    );
    return response.ok ? readFeaturedOrder(await response.json()) : null;
  } catch {
    return null;
  }
}

export async function readFeaturedEditor(staff: StaffPageState) {
  if (staff.status !== "ready" || staff.entry.role !== "owner" || catalogMode() !== "managed")
    return null;
  try {
    const client = await createIdentityClient();
    const { data, error } = await client.rpc("shopthie_featured_collections_editor");
    return error ? null : readFeaturedSettings(data);
  } catch {
    return null;
  }
}

export async function updateFeaturedCollections(form: FormData): Promise<CatalogSaveResult> {
  if (catalogMode() !== "managed") return "unavailable";
  const staff = await getStaffPageState();
  if (staff.status === "unavailable") return "unavailable";
  if (staff.status !== "ready" || staff.entry.role !== "owner") return "denied";
  const edit = parseFeaturedEdit(form);
  if (!edit) return "invalid";
  try {
    const client = await createIdentityClient(true);
    const { data, error } = await client.rpc("shopthie_featured_collections_save", {
      p_revision: edit.revision,
      p_slugs: edit.slugs,
    });
    if (error) return error.code === "42501" ? "denied" : "unavailable";
    if (data === "saved" || data === "unchanged" || data === "invalid" || data === "stale")
      return data;
    return "unavailable";
  } catch {
    return "unavailable";
  }
}
