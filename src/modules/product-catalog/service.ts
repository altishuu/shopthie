import { products } from "../../data/products.ts";
import { headphoneSpecificationFields } from "../../lib/catalog.ts";
import type { HeadphoneSpecificationKey, Product } from "../../types/product.ts";

const MAX_PRICE_MINOR = 9_999_999;
const MAX_REVISION = 2_147_483_647;
const productsById = new Map(products.map((product) => [product.id, product]));
const control = /\p{Cc}/u;

export type CatalogDisplay = { id: string; name: string; description: string; priceMinor: number };
type CatalogEdit = CatalogDisplay & { revision: number };
type SpecificationSettings = { omittedSpecs: HeadphoneSpecificationKey[] };
type CatalogSnapshotRow = CatalogDisplay & SpecificationSettings;
export type CatalogEditorRow = CatalogEdit & SpecificationSettings & { hidden: boolean };
export type CatalogSaveResult =
  "saved" | "unchanged" | "stale" | "invalid" | "denied" | "unavailable";

function safeInteger(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function validText(value: unknown, limit: number, multiline = false): value is string {
  return (
    typeof value === "string" &&
    value.length <= 2 * limit &&
    value.trim().length > 0 &&
    Array.from(value).length <= limit &&
    !control.test(multiline ? value.replaceAll("\n", "") : value)
  );
}

export function editableSpecificationFields(id: string) {
  const product = productsById.get(id);
  if (product?.category !== "headphones") return [];
  return headphoneSpecificationFields.flatMap((field) => {
    const value = product.headphoneSpecifications[field.key];
    return value === null ? [] : [{ ...field, value }];
  });
}

function readOmissions(id: string, input: unknown): HeadphoneSpecificationKey[] | null {
  if (!Array.isArray(input) || input.length > headphoneSpecificationFields.length) return null;
  const ordered = editableSpecificationFields(id)
    .map(({ key }) => key)
    .filter((key) => input.includes(key));
  return ordered.length === input.length && ordered.every((key, i) => input[i] === key)
    ? ordered
    : null;
}

// Partial snapshots are never mixed with fixture names/prices. Reject unknown IDs or fields.
export function readCatalogRows(data: unknown, editor: true): CatalogEditorRow[] | null;
export function readCatalogRows(data: unknown, editor: false): CatalogSnapshotRow[] | null;
export function readCatalogRows(data: unknown, editor: boolean): CatalogSnapshotRow[] | null {
  if (!Array.isArray(data) || data.length !== productsById.size) return null;
  const rows = new Map<string, CatalogSnapshotRow | null>();
  for (const row of data) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const size = Object.keys(row).length;
    const { id, name, description, price_minor, currency, revision, hidden, omitted_specs } =
      row as Record<string, unknown>;
    if (typeof id !== "string" || !productsById.has(id) || rows.has(id)) return null;
    if (!editor && size === 2 && hidden === true) {
      rows.set(id, null);
      continue;
    }
    const omittedSpecs = readOmissions(id, omitted_specs);
    if (
      size !== (editor ? 8 : 6) ||
      !omittedSpecs ||
      !validText(name, 120) ||
      !validText(description, 2000, true) ||
      !safeInteger(price_minor, MAX_PRICE_MINOR) ||
      currency !== "USD" ||
      (editor && (!safeInteger(revision, MAX_REVISION) || typeof hidden !== "boolean"))
    )
      return null;
    rows.set(id, {
      id,
      name,
      description,
      priceMinor: price_minor,
      omittedSpecs,
      ...(editor ? { revision, hidden } : {}),
    });
  }
  return products.map(({ id }) => rows.get(id)).filter((row) => row != null);
}

export function applyCatalog(rows: CatalogSnapshotRow[]): Product[] {
  const changes = new Map(rows.map((row) => [row.id, row]));
  return products.flatMap((base) => {
    const change = changes.get(base.id);
    if (!change) return [];
    const { name, description, priceMinor, omittedSpecs } = change;
    const product = { ...base, name, description, priceMinor };
    if (product.category === "headphones" && omittedSpecs.length) {
      product.headphoneSpecifications = { ...product.headphoneSpecifications };
      for (const key of omittedSpecs) product.headphoneSpecifications[key] = null;
    }
    return [product];
  });
}

function parseRevision(form: FormData) {
  const id = form.get("id");
  const raw = form.get("revision");
  if (
    form.getAll("id").length !== 1 ||
    form.getAll("revision").length !== 1 ||
    typeof id !== "string" ||
    !productsById.has(id) ||
    typeof raw !== "string" ||
    !/^(?:0|[1-9][0-9]{0,9})$/.test(raw)
  )
    return null;
  const revision = Number(raw);
  return safeInteger(revision, MAX_REVISION) ? { id, revision } : null;
}

export function parseVisibility(form: FormData) {
  const identity = parseRevision(form);
  const visibility = form.get("visibility");
  if (
    !identity ||
    form.getAll("visibility").length !== 1 ||
    (visibility !== "hidden" && visibility !== "visible")
  )
    return null;
  return { ...identity, hidden: visibility === "hidden" };
}

export function parseSpecificationEdit(form: FormData) {
  const identity = parseRevision(form);
  if (!identity) return null;
  const fields = editableSpecificationFields(identity.id);
  if (!fields.length) return null;
  const allowed = new Set(["id", "revision", ...fields.map(({ key }) => key)]);
  for (const key of form.keys()) if (!allowed.has(key)) return null;
  const omittedSpecs: HeadphoneSpecificationKey[] = [];
  for (const { key } of fields) {
    const [choice, ...duplicates] = form.getAll(key);
    if (duplicates.length || (choice !== "list" && choice !== "omit")) return null;
    if (choice === "omit") omittedSpecs.push(key);
  }
  return { ...identity, omittedSpecs };
}

export function parseEdit(form: FormData): CatalogEdit | null {
  const identity = parseRevision(form);
  const fields = ["name", "description", "price"] as const;
  if (fields.some((field) => form.getAll(field).length !== 1)) return null;
  const [rawName, rawDescription, price] = fields.map((field) => form.get(field));
  if (
    !identity ||
    typeof rawName !== "string" ||
    typeof rawDescription !== "string" ||
    typeof price !== "string" ||
    !/^(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,2})?$/.test(price)
  )
    return null;
  const [dollars, cents = ""] = price.split(".");
  const priceMinor = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));

  const name = rawName.trim();
  const description = rawDescription.replaceAll("\r\n", "\n").trim();
  if (
    !validText(name, 120) ||
    !validText(description, 2000, true) ||
    !safeInteger(priceMinor, MAX_PRICE_MINOR)
  )
    return null;
  return { ...identity, name, description, priceMinor };
}
