import "server-only";
import { createIdentityClient } from "@/platform/supabase/server";
import type { StaffPageState } from "@/modules/staff/types";
import { catalogMode } from "./server";

const pageSize = 20;
const productIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const fieldLabels = new Map([
  ["name", "Name"],
  ["description", "Description"],
  ["price_minor", "Display price"],
  ["hidden", "Product hidden"],
  ["restored", "Product restored"],
  ["published", "Product published"],
  ["specification.chip", "Chip specification"],
  ["specification.noise_control", "Noise control specification"],
  ["specification.battery", "Battery specification"],
]);

type Cursor = { product: string; revision: number };
type Event = Cursor & { createdAt: string; fields: string[] };
type History =
  { status: "ready"; events: Event[]; next: Cursor | null } | { status: "invalid" | "unavailable" };
export type HistorySearch = Record<string, string | string[] | undefined>;

function validProduct(value: unknown): value is string {
  return typeof value === "string" && value.length <= 80 && productIdPattern.test(value);
}

function validRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 2147483647;
}

function readEvents(data: unknown): Event[] | null {
  if (!Array.isArray(data) || data.length > pageSize + 1) return null;
  const events: Event[] = [];
  for (const entry of data) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const row: Record<string, unknown> = entry;
    if (
      Object.keys(row).length !== 4 ||
      !validProduct(row.product_id) ||
      !validRevision(row.revision) ||
      typeof row.created_at !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(row.created_at) ||
      !Array.isArray(row.changed_fields) ||
      row.changed_fields.length < 1 ||
      row.changed_fields.length > fieldLabels.size
    )
      return null;
    const fields: string[] = [];
    for (const field of row.changed_fields) {
      const label = typeof field === "string" && fieldLabels.get(field);
      if (!label) return null;
      fields.push(label);
    }
    events.push({
      product: row.product_id,
      revision: row.revision,
      createdAt: row.created_at,
      fields,
    });
  }
  return events;
}

export async function readCatalogHistory(
  staff: StaffPageState,
  search: HistorySearch,
): Promise<History> {
  if (staff.status !== "ready" || staff.entry.role !== "owner" || catalogMode() !== "managed")
    return { status: "unavailable" };
  let cursor: Cursor | null = null;
  if (search.product !== undefined || search.revision !== undefined) {
    if (
      !validProduct(search.product) ||
      typeof search.revision !== "string" ||
      !/^[1-9][0-9]{0,9}$/.test(search.revision)
    )
      return { status: "invalid" };
    const revision = Number(search.revision);
    if (!validRevision(revision)) return { status: "invalid" };
    cursor = { product: search.product, revision };
  }
  try {
    const client = await createIdentityClient();
    const { data, error } = await client.rpc("shopthie_catalog_history", {
      p_before_product: cursor?.product ?? null,
      p_before_revision: cursor?.revision ?? null,
    });
    if (error) return { status: error.code === "22023" ? "invalid" : "unavailable" };
    const events = readEvents(data);
    if (!events) return { status: "unavailable" };
    if (events.length <= pageSize) return { status: "ready", events, next: null };
    const { product, revision } = events[pageSize - 1];
    return { status: "ready", events: events.slice(0, pageSize), next: { product, revision } };
  } catch {
    return { status: "unavailable" };
  }
}
