import { products } from "../../data/products.ts";
import {
  editableSpecificationFields,
  MAX_PRICE_MINOR,
  MAX_REVISION,
  readUSDPrice,
  safeInteger,
  validText,
} from "./service.ts";

export const catalogCsvHeaders = [
  "id",
  "revision",
  "name",
  "description",
  "price_usd",
  "currency",
  "hidden",
  "omitted_specs",
] as const;
const maxCsvBytes = 512 * 1024;
const formulaStart = /^[=+\-@]/;
const fixtureProducts = new Map(products.map((product) => [product.id, product]));

export type CatalogBulkRow = {
  id: string;
  revision: number;
  name: string;
  description: string;
  priceMinor: number;
  hidden: boolean;
  omittedSpecs: string[];
};
export type CatalogCsvPreview = { rows: CatalogBulkRow[] | null; errors: string[] };

function csvCell(value: string) {
  const protectedValue = formulaStart.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(protectedValue)
    ? `"${protectedValue.replaceAll('"', '""')}"`
    : protectedValue;
}

export function serializeCatalogCsv(rows: readonly CatalogBulkRow[]) {
  const lines = [catalogCsvHeaders.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        String(row.revision),
        row.name,
        row.description,
        (row.priceMinor / 100).toFixed(2),
        "USD",
        String(row.hidden),
        row.omittedSpecs.join("|") ,
      ].map(csvCell).join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

function parseCells(csv: string): string[][] | null {
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < csv.length; i += 1) {
    const char = csv[i];
    if (quoted) {
      if (char === '"' && csv[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ",") {
      rows.at(-1)!.push(cell);
      cell = "";
    } else if (char === "\n") {
      rows.at(-1)!.push(cell.endsWith("\r") ? cell.slice(0, -1) : cell);
      rows.push([]);
      cell = "";
    } else cell += char;
  }
  if (quoted) return null;
  if (cell.length || rows.at(-1)!.length) rows.at(-1)!.push(cell);
  if (rows.at(-1)?.length === 0 || (rows.at(-1)?.length === 1 && rows.at(-1)![0] === ""))
    rows.pop();
  return rows;
}

function unprotect(value: string) {
  return formulaStart.test(value.slice(1)) && value.startsWith("'") ? value.slice(1) : value;
}

function formulaSafe(value: string) {
  return !formulaStart.test(value) || value.startsWith("'");
}

export function parseCatalogCsv(input: string, expectedRows?: readonly CatalogBulkRow[]): CatalogCsvPreview {
  const errors: string[] = [];
  const currentRows = expectedRows ?? rowsFromFixtures();
  const currentProducts = new Map(currentRows.map((row) => [row.id, row]));
  if (typeof input !== "string" || new TextEncoder().encode(input).byteLength > maxCsvBytes) {
    return { rows: null, errors: ["CSV file is too large."] };
  }
  const cells = parseCells(input.replace(/^\uFEFF/, ""));
  if (!cells || cells.length < 2 || cells[0].join(",") !== catalogCsvHeaders.join(",")) {
    return { rows: null, errors: ["CSV header is invalid."] };
  }
  if (cells.length - 1 > currentProducts.size) errors.push("CSV contains too many rows.");
  const seen = new Set<string>();
  const result: CatalogBulkRow[] = [];
  for (const raw of cells.slice(1)) {
    if (raw.length === 1 && raw[0] === "") continue;
    if (raw.length !== catalogCsvHeaders.length) {
      errors.push("Each CSV row must contain exactly 8 columns.");
      continue;
    }
    const [rawId, rawRevision, rawName, rawDescription, rawPrice, currency, rawHidden, rawSpecs] = raw;
    if ([rawId, rawName, rawDescription, rawPrice, rawSpecs].some((value) => !formulaSafe(value))) {
      errors.push("Formula-like values must be prefixed with an apostrophe.");
      continue;
    }
    const id = unprotect(rawId);
    const name = unprotect(rawName).trim();
    const description = unprotect(rawDescription).replaceAll("\r\n", "\n").trim();
    const price = unprotect(rawPrice);
    const omittedSpecs = rawSpecs ? rawSpecs.split("|") : [];
    const product = currentProducts.get(id);
    const fixtureProduct = fixtureProducts.get(id);
    const revision = /^(?:0|[1-9][0-9]{0,9})$/.test(rawRevision) ? Number(rawRevision) : -1;
    const priceMinor = currency === "USD" ? readUSDPrice(price) : null;
    const validSpecs = product && fixtureProduct
      ? omittedSpecs.every((key) => editableSpecificationFields(id).some((field) => field.key === key))
      : product
        ? omittedSpecs.length === 0
        : false;
    if (!product) errors.push("Only existing products may be imported.");
    else if (seen.has(id)) errors.push("Duplicate product ID.");
    else if (rawHidden !== "false") errors.push("Hidden must be exactly false; hiding products is not supported.");
    else if (!safeInteger(revision, MAX_REVISION)) errors.push("Revision is invalid.");
    else if (expectedRows && expectedRows.find((row) => row.id === id)?.revision !== revision)
      errors.push("Revision does not match the current catalog.");
    else if (!validText(name, 120) || !validText(description, 2000, true) || priceMinor === null || !safeInteger(priceMinor, MAX_PRICE_MINOR) || !validSpecs)
      errors.push("One or more product fields are invalid.");
    else result.push({ id, revision, name, description, priceMinor, hidden: false, omittedSpecs });
    seen.add(id);
  }
  if (seen.size !== currentProducts.size) errors.push("Every existing product must be included.");
  return errors.length ? { rows: null, errors: [...new Set(errors)] } : { rows: result, errors: [] };
}

function rowsFromFixtures(): CatalogBulkRow[] {
  return products.map((product, index) => ({
    id: product.id,
    revision: index,
    name: product.name,
    description: product.description,
    priceMinor: product.priceMinor,
    hidden: false,
    omittedSpecs: [],
  }));
}
