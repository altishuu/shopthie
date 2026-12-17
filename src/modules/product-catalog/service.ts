import { categoryDefinitions, products } from "../../data/products.ts";
import { headphoneSpecificationFields } from "../../lib/catalog.ts";
import {
  maxDemoStock,
  standardVariantId,
  standardVariantLabel,
  validProductSlug,
} from "../../lib/catalog-product-identity.ts";
import type {
  HeadphoneSpecificationKey,
  Product,
  ProductAsset,
  ProductCategory,
} from "../../types/product.ts";

export const MAX_PRICE_MINOR = 9_999_999;
export const MAX_REVISION = 2_147_483_647;
const productsById = new Map(products.map((product) => [product.id, product]));
const control = /\p{Cc}/u;

export type CatalogDisplay = { id: string; name: string; description: string; priceMinor: number };
type CatalogEdit = CatalogDisplay & { revision: number };
type SpecificationSettings = { omittedSpecs: HeadphoneSpecificationKey[] };
type PublishedDetails = { brand: string; category: ProductCategory; demoStock: number };
type CatalogSnapshotRow = CatalogDisplay &
  SpecificationSettings & { publishedDetails?: PublishedDetails };
export type CatalogEditorRow = CatalogEdit & SpecificationSettings & { hidden: boolean };
export type CatalogSaveResult =
  "saved" | "unchanged" | "stale" | "invalid" | "denied" | "unavailable";

export function safeInteger(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

export function validText(value: unknown, limit: number, multiline = false): value is string {
  return (
    typeof value === "string" &&
    value.length <= 2 * limit &&
    value.trim().length > 0 &&
    Array.from(value).length <= limit &&
    !control.test(multiline ? value.replaceAll("\n", "") : value)
  );
}

export function validCategory(value: unknown): value is ProductCategory {
  return categoryDefinitions.some(({ slug }) => slug === value);
}

export const productImagePlaceholder: ProductAsset = {
  src: "/images/product-placeholder.svg",
  width: 640,
  height: 480,
  alt: "No product photograph available",
  creditId: null,
};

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

// Every original ID must still be represented. New public rows additionally
// require authoring metadata (except ID-only tombstones for hidden products).
export function readCatalogRows(
  data: unknown,
  editor: true,
  extended?: boolean,
): CatalogEditorRow[] | null;
export function readCatalogRows(
  data: unknown,
  editor: false,
  extended?: boolean,
): CatalogSnapshotRow[] | null;
export function readCatalogRows(
  data: unknown,
  editor: boolean,
  extended = false,
): CatalogSnapshotRow[] | null {
  if (!Array.isArray(data) || data.length < productsById.size) return null;
  const rows = new Map<string, CatalogSnapshotRow | null>();
  for (const row of data) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const size = Object.keys(row).length;
    const {
      id,
      name,
      description,
      price_minor,
      currency,
      revision,
      hidden,
      omitted_specs,
      brand,
      category,
      demo_stock,
    } = row as Record<string, unknown>;
    if (!validProductSlug(id) || rows.has(id)) return null;
    const added = !productsById.has(id);
    if (added && !extended) return null;
    if (!editor && size === 2 && hidden === true) {
      rows.set(id, null);
      continue;
    }
    const omittedSpecs = readOmissions(id, omitted_specs);
    let publishedDetails: PublishedDetails | undefined;
    if (added && !editor) {
      if (
        !validText(brand, 80) ||
        !validCategory(category) ||
        !safeInteger(demo_stock, maxDemoStock)
      )
        return null;
      publishedDetails = { brand, category, demoStock: demo_stock };
    }
    if (
      size !== (editor ? 8 : added ? 9 : 6) ||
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
      ...(publishedDetails ? { publishedDetails } : {}),
    });
  }
  if (!products.every(({ id }) => rows.has(id))) return null;
  const addedIds = [...rows.keys()].filter((id) => !productsById.has(id)).sort();
  return [...productsById.keys(), ...addedIds]
    .map((id) => rows.get(id))
    .filter((row) => row != null);
}

export function applyCatalog(rows: CatalogSnapshotRow[]): Product[] {
  const changes = new Map(rows.map((row) => [row.id, row]));
  const effective = products.flatMap((base) => {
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
  for (const { id, name, description, priceMinor, publishedDetails } of rows) {
    if (!publishedDetails) continue;
    const { brand, category, demoStock } = publishedDetails;
    const common = {
      id,
      slug: id,
      name,
      description,
      priceMinor,
      brand,
      currency: "USD",
      images: [productImagePlaceholder],
      variants: [{ id: standardVariantId, label: standardVariantLabel, demoStock, imageIndex: 0 }],
      specificationSources: [],
    };
    effective.push(
      category === "headphones"
        ? {
            ...common,
            category,
            headphoneSpecifications: { chip: null, noise_control: null, battery: null },
          }
        : { ...common, category, specifications: [] },
    );
  }
  return effective;
}

// Keep the v3 display contract intact. An incomplete option map invalidates
// the entire live read, rather than substituting any fixture or draft quantity.
export function readInventorySnapshot(data: unknown, orders = false): Product[] | null {
  if (!Array.isArray(data)) return null;
  const availability = new Map<string, Record<string, unknown>>();
  const display = [];
  for (const item of data as unknown[]) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const { stock, ...row } = item as Record<string, unknown>;
    if (!validProductSlug(row.id)) return null;
    if (row.hidden === true) {
      if ("stock" in item) return null;
    } else {
      if (!stock || typeof stock !== "object" || Array.isArray(stock)) return null;
      availability.set(row.id, stock as Record<string, unknown>);
    }
    display.push(row);
  }
  const rows = readCatalogRows(display, false, true);
  if (!rows) return null;
  const catalog = applyCatalog(rows);
  for (const product of catalog) {
    const limits = availability.get(product.id);
    if (!limits || Object.keys(limits).length !== product.variants.length) return null;
    const variants = [];
    for (const variant of product.variants) {
      const availableStock = limits[variant.id];
      if (!Object.hasOwn(limits, variant.id) || !safeInteger(availableStock, maxDemoStock))
        return null;
      variants.push({ ...variant, availableStock });
    }
    product.variants = variants;
    // Remove only the original seed disclaimer, never rewrite authored copy.
    if (product.description === productsById.get(product.id)?.description)
      product.description = orders
        ? product.description
            .replace(" Mock USD price and stock; not a live offer.", "")
            .replace("demo ", "")
        : product.description.replace("Mock USD price and stock;", "Demo USD price;");
  }
  return catalog;
}

export function readRevision(raw: string) {
  if (!/^(?:0|[1-9][0-9]{0,9})(?![\s\S])/.test(raw)) return null;
  const revision = Number(raw);
  return safeInteger(revision, MAX_REVISION) ? revision : null;
}

function parseRevision(form: FormData, extended = false) {
  const id = form.get("id");
  const raw = form.get("revision");
  if (
    form.getAll("id").length !== 1 ||
    form.getAll("revision").length !== 1 ||
    !validProductSlug(id) ||
    (!extended && !productsById.has(id)) ||
    typeof raw !== "string"
  )
    return null;
  const revision = readRevision(raw);
  return revision === null ? null : { id, revision };
}

export function parseVisibility(form: FormData, extended = false) {
  const identity = parseRevision(form, extended);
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

export function readUSDPrice(price: string) {
  if (!/^(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,2})?(?![\s\S])/.test(price)) return null;
  const [dollars, cents = ""] = price.split(".");
  return Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
}

export function parseEdit(form: FormData, extended = false): CatalogEdit | null {
  const identity = parseRevision(form, extended);
  const fields = ["name", "description", "price"] as const;
  if (fields.some((field) => form.getAll(field).length !== 1)) return null;
  const [rawName, rawDescription, price] = fields.map((field) => form.get(field));
  if (
    !identity ||
    typeof rawName !== "string" ||
    typeof rawDescription !== "string" ||
    typeof price !== "string"
  )
    return null;
  const priceMinor = readUSDPrice(price);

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
