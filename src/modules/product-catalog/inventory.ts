import { products } from "../../data/products.ts";
import {
  validProductSlug,
  standardVariantId,
  standardVariantLabel,
} from "../../lib/catalog-product-identity.ts";
import { record } from "../work/policy.ts";
import { MAX_REVISION, readRevision, safeInteger, validText } from "./service.ts";

export const reasons = {
  initial_count: "Initial count",
  received: "Received stock",
  correction: "Count correction",
  damaged: "Damaged stock",
};
type Reason = keyof typeof reasons;
function reason(value: unknown): value is Reason {
  return typeof value === "string" && Object.hasOwn(reasons, value);
}
const maxCount = 999999;
export const historyReasons = {
  ...reasons,
  order_placed: "Customer order",
  order_cancelled: "Customer cancellation",
  order_returned: "Customer return",
};
type Entry = {
  revision: number;
  quantity: number;
  reason: keyof typeof historyReasons;
  time: string;
};
export type InventoryRow = {
  id: string;
  variant: string;
  name: string;
  label: string;
  quantity: number;
  revision: number;
  history: Entry[];
};
function optionLabel(id: string, variant: string) {
  const product = products.find((p) => p.id === id);
  return product
    ? product.variants.find((v) => v.id === variant)?.label
    : variant === standardVariantId
      ? standardVariantLabel
      : undefined;
}
export function decodeInventory(input: unknown): InventoryRow[] | null {
  if (!Array.isArray(input)) return null;
  const seen = new Set<string>();
  const rows: InventoryRow[] = [];
  for (const row of input) {
    if (!record(row, ["product_id", "variant_id", "name", "quantity", "revision", "history"]))
      return null;
    const { product_id: id, variant_id: variant, name, quantity, revision, history } = row;
    if (
      !validProductSlug(id) ||
      !validProductSlug(variant) ||
      !validText(name, 120) ||
      !safeInteger(quantity, maxCount) ||
      !safeInteger(revision, MAX_REVISION) ||
      !Array.isArray(history) ||
      history.length !== Math.min(revision, 5) ||
      (!revision && quantity !== 0)
    )
      return null;
    const label = optionLabel(id, variant);
    const key = `${id}:${variant}`;
    if (!label || seen.has(key)) return null;
    seen.add(key);
    const entries: Entry[] = [];
    for (const event of history) {
      if (
        !record(event, ["quantity", "revision", "reason", "recorded_at"]) ||
        !(
          reason(event.reason) ||
          event.reason === "order_placed" ||
          event.reason === "order_cancelled" ||
          event.reason === "order_returned"
        ) ||
        !safeInteger(event.quantity, maxCount) ||
        event.revision !== revision - entries.length ||
        (!entries.length && event.quantity !== quantity) ||
        typeof event.recorded_at !== "string" ||
        !Number.isFinite(Date.parse(event.recorded_at))
      )
        return null;
      entries.push({
        revision: event.revision,
        quantity: event.quantity,
        reason: event.reason,
        time: new Date(event.recorded_at).toISOString(),
      });
    }
    rows.push({ id, variant, name, label, quantity, revision, history: entries });
  }
  return products.every((p) => p.variants.every((v) => seen.has(`${p.id}:${v.id}`))) ? rows : null;
}
export function parseCount(form: FormData) {
  if (!(form instanceof FormData)) return null;
  const fields = ["id", "variant", "revision", "quantity", "reason"];
  if (
    [...form.keys()].length !== fields.length ||
    fields.some((key) => form.getAll(key).length !== 1)
  )
    return null;
  const [id, variant, version, count, why] = fields.map((k) => form.get(k));
  if (
    !validProductSlug(id) ||
    !validProductSlug(variant) ||
    !optionLabel(id, variant) ||
    typeof version !== "string" ||
    typeof count !== "string" ||
    !reason(why)
  )
    return null;
  const revision = readRevision(version),
    quantity = readRevision(count);
  if (revision === null || revision === MAX_REVISION || quantity === null || quantity > maxCount)
    return null;
  return {
    p_id: id,
    p_variant: variant,
    p_revision: revision,
    p_quantity: quantity,
    p_reason: why,
  };
}
