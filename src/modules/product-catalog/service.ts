import { products } from "../../data/products.ts";
import type { Product } from "../../types/product.ts";

const MAX_PRICE_MINOR = 9_999_999;
const MAX_REVISION = 2_147_483_647;
const knownIds = new Set(products.map(({ id }) => id));
const control = /\p{Cc}/u;

export type CatalogDisplay = { id: string; name: string; description: string; priceMinor: number };
type CatalogEdit = CatalogDisplay & { revision: number };
export type CatalogEditorRow = CatalogEdit & { hidden: boolean };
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
  const rows = new Map<string, CatalogDisplay | null>();
  for (const row of data) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const size = Object.keys(row).length;
    const { id, name, description, price_minor, currency, revision, hidden } = row as Record<
      string,
      unknown
    >;
    if (typeof id !== "string" || !knownIds.has(id) || rows.has(id)) return null;
    if (!editor && size === 2 && hidden === true) {
      rows.set(id, null);
      continue;
    }
    if (
      size !== (editor ? 7 : 5) ||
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
      ...(editor ? { revision, hidden } : {}),
    });
  }
  return products.map(({ id }) => rows.get(id)).filter((row) => row != null);
}

export function applyCatalog(rows: CatalogDisplay[]): Product[] {
  const changes = new Map(rows.map((row) => [row.id, row]));
  return products.flatMap((base) => {
    const change = changes.get(base.id);
    if (!change) return [];
    const { name, description, priceMinor } = change;
    return [{ ...base, name, description, priceMinor }];
  });
}

function parseRevision(form: FormData) {
  const id = form.get("id");
  const raw = form.get("revision");
  if (
    form.getAll("id").length !== 1 ||
    form.getAll("revision").length !== 1 ||
    typeof id !== "string" ||
    !knownIds.has(id) ||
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
