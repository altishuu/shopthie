import { maxDemoStock, validProductSlug } from "../../lib/catalog-product-identity.ts";
import type { ProductCategory } from "../../types/product.ts";
import {
  MAX_PRICE_MINOR,
  MAX_REVISION,
  readRevision,
  readUSDPrice,
  safeInteger,
  validCategory,
  validText,
} from "./service.ts";

type DraftFields = {
  name: string | null;
  description: string | null;
  priceMinor: number | null;
  brand: string | null;
  category: ProductCategory | null;
  demoStock: number | null;
};
export type ProductDraft = DraftFields & { id: string; revision: number };
export type DraftFailure = "invalid" | "taken" | "stale" | "incomplete" | "denied" | "unavailable";
export const draftsPath = "/admin/products/drafts";
export function draftPath(id: string, preview = false) {
  return `${draftsPath}?draft=${encodeURIComponent(id)}${preview ? "&view=preview" : ""}`;
}

const contentFields = ["id", "revision", "name", "description", "brand", "category"] as const;
const allFields = [...contentFields, "price", "stock"] as const;

function formValues(form: FormData, keys: readonly string[]) {
  if (!(form instanceof FormData)) return null;
  for (const key of form.keys()) {
    // React can include its own submit metadata in progressively enhanced forms.
    if (!keys.includes(key) && !key.startsWith("$ACTION_")) return null;
  }
  const values = keys.map((key) => form.getAll(key));
  const strings: string[] = [];
  for (const parts of values) {
    if (parts.length !== 1 || typeof parts[0] !== "string") return null;
    strings.push(parts[0]);
  }
  return strings;
}

export function parseDraftSave(
  form: FormData,
  canSetCommerce = true,
): (DraftFields & { id: string; revision: number | null }) | null {
  const values = formValues(form, canSetCommerce ? allFields : contentFields);
  if (!values) return null;
  const [
    id,
    version,
    rawName,
    rawDescription,
    rawBrand,
    rawCategory,
    rawPrice = "",
    rawStock = "",
  ] = values;
  const revision = readRevision(version);
  const name = rawName.trim() || null;
  const description = rawDescription.replaceAll("\r\n", "\n").trim() || null;
  const brand = rawBrand.trim() || null;
  const category = rawCategory === "" ? null : rawCategory;
  const priceMinor = readUSDPrice(rawPrice);
  const demoStock = /^[0-9](?![\s\S])/.test(rawStock) ? Number(rawStock) : null;
  if (
    !validProductSlug(id) ||
    (version !== "" && revision === null) ||
    (name !== null && !validText(name, 120)) ||
    (description !== null && !validText(description, 2000, true)) ||
    (brand !== null && !validText(brand, 80)) ||
    (category !== null && !validCategory(category)) ||
    (rawPrice !== "" && priceMinor === null) ||
    (rawStock !== "" && !safeInteger(demoStock, maxDemoStock))
  )
    return null;
  return { id, revision, name, description, priceMinor, brand, category, demoStock };
}

export function parseDraftPublish(form: FormData) {
  const [id, raw] = formValues(form, ["id", "revision"]) ?? [];
  if (!validProductSlug(id) || typeof raw !== "string") return null;
  const revision = readRevision(raw);
  return revision === null ? null : { id, revision };
}

export function readDraftRows(data: unknown): ProductDraft[] | null {
  if (!Array.isArray(data)) return null;
  const result: ProductDraft[] = [];
  const ids = new Set<string>();
  for (const row of data) {
    if (
      row === null ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      Object.keys(row).length !== 8
    )
      return null;
    const { id, revision, name, description, price_minor, brand, category, demo_stock } =
      row as Record<string, unknown>;
    if (
      !validProductSlug(id) ||
      ids.has(id) ||
      !safeInteger(revision, MAX_REVISION) ||
      (name !== null && !validText(name, 120)) ||
      (description !== null && !validText(description, 2000, true)) ||
      (price_minor !== null && !safeInteger(price_minor, MAX_PRICE_MINOR)) ||
      (brand !== null && !validText(brand, 80)) ||
      (category !== null && !validCategory(category)) ||
      (demo_stock !== null && !safeInteger(demo_stock, maxDemoStock))
    )
      return null;
    ids.add(id);
    result.push({
      id,
      revision,
      name,
      description,
      priceMinor: price_minor,
      brand,
      category,
      demoStock: demo_stock,
    });
  }
  return result;
}

export function missingDraftFields(draft: ProductDraft) {
  return (
    [
      [draft.name, "Name"],
      [draft.brand, "Brand"],
      [draft.category, "Category"],
      [draft.description, "Description"],
      [draft.priceMinor, "Display price (USD)"],
      [draft.demoStock, "Demo quantity limit"],
    ] as const
  ).flatMap(([value, label]) => (value === null ? [label] : []));
}
