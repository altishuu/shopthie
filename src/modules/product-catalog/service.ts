import { products } from "../../data/products.ts";
import type { Product } from "../../types/product.ts";

const MAX_PRICE_MINOR = 9_999_999;
const MAX_REVISION = 2_147_483_647;
const knownIds = new Set(products.map(({ id }) => id));
const control = /\p{Cc}/u;

export type CatalogDisplay = { id: string; name: string; description: string; priceMinor: number };
export type CatalogEditorRow = CatalogDisplay & { revision: number };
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

// Partial snapshots are never mixed with fixture names/prices. Reject unknown IDs or fields.
export function readCatalogRows(data: unknown, editor: true): CatalogEditorRow[] | null;
export function readCatalogRows(data: unknown, editor: false): CatalogDisplay[] | null;
export function readCatalogRows(data: unknown, editor: boolean): CatalogDisplay[] | null {
  if (!Array.isArray(data) || data.length !== knownIds.size) return null;
  const rows = new Map<string, CatalogDisplay>();
  for (const row of data) {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      Object.keys(row).length !== (editor ? 6 : 5)
    )
      return null;
    const { id, name, description, price_minor, currency, revision } = row as Record<
      string,
      unknown
    >;
    if (
      typeof id !== "string" ||
      !knownIds.has(id) ||
      rows.has(id) ||
      !validText(name, 120) ||
      !validText(description, 2000, true) ||
      !safeInteger(price_minor, MAX_PRICE_MINOR) ||
      currency !== "USD" ||
      (editor && !safeInteger(revision, MAX_REVISION))
    )
      return null;
    rows.set(id, {
      id,
      name,
      description,
      priceMinor: price_minor,
      ...(editor ? { revision } : {}),
    });
  }
  return products.map(({ id }) => rows.get(id)!);
}

export function applyCatalog(rows: CatalogDisplay[]): Product[] {
  const changes = new Map(rows.map((row) => [row.id, row]));
  return products.map((base) => {
    const { name, description, priceMinor } = changes.get(base.id)!;
    return { ...base, name, description, priceMinor };
  });
}

export function parseEdit(form: FormData): CatalogEditorRow | null {
  const fields = ["id", "name", "description", "price", "revision"] as const;
  if (fields.some((field) => form.getAll(field).length !== 1)) return null;
  const [id, rawName, rawDescription, price, rawRevision] = fields.map((field) => form.get(field));
  if (
    typeof id !== "string" ||
    !knownIds.has(id) ||
    typeof rawName !== "string" ||
    typeof rawDescription !== "string" ||
    typeof price !== "string" ||
    typeof rawRevision !== "string" ||
    !/^(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,2})?$/.test(price) ||
    !/^(?:0|[1-9][0-9]{0,9})$/.test(rawRevision)
  )
    return null;
  const [dollars, cents = ""] = price.split(".");
  const priceMinor = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
  const revision = Number(rawRevision);
  const name = rawName.trim();
  const description = rawDescription.replaceAll("\r\n", "\n").trim();
  if (
    !validText(name, 120) ||
    !validText(description, 2000, true) ||
    !safeInteger(revision, MAX_REVISION) ||
    !safeInteger(priceMinor, MAX_PRICE_MINOR)
  )
    return null;
  return { id, name, description, priceMinor, revision };
}
