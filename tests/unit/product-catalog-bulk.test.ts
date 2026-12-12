import test from "node:test";
import assert from "node:assert/strict";
import { products } from "../../src/data/products.ts";
import {
  catalogCsvHeaders,
  parseCatalogCsv,
  serializeCatalogCsv,
  type CatalogBulkRow,
} from "../../src/modules/product-catalog/bulk.ts";

const rows: CatalogBulkRow[] = products.map((product, index) => ({
  id: product.id,
  revision: index,
  name: product.name,
  description: product.description,
  priceMinor: product.priceMinor,
  hidden: false,
  omittedSpecs: [],
}));

test("catalog CSV export round-trips existing product rows and escapes commas, quotes, and newlines", () => {
  const csv = serializeCatalogCsv(rows);
  assert.match(csv, new RegExp(`^${catalogCsvHeaders.join(",")}\\r\\n`));
  assert.deepEqual(parseCatalogCsv(csv), { rows, errors: [] });
});

test("catalog CSV preview rejects unknown, duplicate, missing, and destructive rows", () => {
  const header = catalogCsvHeaders.join(",");
  const row = (id: string) => `${id},0,Name,Description,10.00,USD,false,`;
  for (const [csv, message] of [
    [`${header}\r\n${row("new-product")}`, "Only existing products may be imported."],
    [`${header}\r\n${row(rows[0].id)}\r\n${row(rows[0].id)}`, "Duplicate product ID."],
    [`${header}\r\n${row(rows[0].id)}\r\n${row(rows[1].id)}`, "Every existing product must be included."],
    [`${header}\r\n${row(rows[0].id).replace(",false,", ",true,")}`, "Hidden must be exactly false; hiding products is not supported."],
  ] as const) {
    const result = parseCatalogCsv(csv);
    assert.equal(result.rows, null);
    assert.ok(result.errors.includes(message), result.errors.join("; "));
  }
});

test("catalog CSV preview rejects spreadsheet formulas unless explicitly protected", () => {
  const unsafe = serializeCatalogCsv(rows).replace("AirPods Max", "=HYPERLINK(\"x\")");
  const safe = serializeCatalogCsv(rows).replace("AirPods Max", "'=HYPERLINK(\"x\")");
  assert.equal(parseCatalogCsv(unsafe).rows, null);
  assert.ok(parseCatalogCsv(unsafe).errors.includes("Formula-like values must be prefixed with an apostrophe."));
  assert.equal(parseCatalogCsv(safe).rows?.[0].name, "=HYPERLINK(\"x\")");
});

test("catalog CSV preview bounds row count and rejects malformed columns", () => {
  const header = catalogCsvHeaders.join(",");
  const tooMany = `${header}\r\n${rows[0].id},0,Name,Description,10.00,USD,false,\r\n${rows[1].id},0,Name,Description,10.00,USD,false,`;
  assert.ok(parseCatalogCsv(tooMany).errors.includes("Every existing product must be included."));
  assert.ok(parseCatalogCsv(`${header},extra\r\n`).errors.length > 0);
});

test("catalog CSV preview compares each row with the current revision", () => {
  const csv = serializeCatalogCsv(rows).replace(`${rows[0].id},0,`, `${rows[0].id},1,`);
  const result = parseCatalogCsv(csv, rows);
  assert.equal(result.rows, null);
  assert.ok(result.errors.includes("Revision does not match the current catalog."));
});

test("catalog CSV preview validates against the current exported catalog, including added products", () => {
  const added: CatalogBulkRow = {
    id: "added-product",
    revision: 7,
    name: "Added product",
    description: "A currently published product",
    priceMinor: 1234,
    hidden: false,
    omittedSpecs: [],
  };
  const current = [...rows, added];
  const result = parseCatalogCsv(serializeCatalogCsv(current), current);
  assert.deepEqual(result, { rows: current, errors: [] });
});

test("catalog CSV preview accepts only the non-destructive hidden representation", () => {
  const header = catalogCsvHeaders.join(",");
  for (const hidden of ["true", "maybe", "0", "FALSE"]) {
    const csv = `${header}\r\n${rows.map((row) =>
      `${row.id},${row.revision},${row.name},${row.description},${(row.priceMinor / 100).toFixed(2)},USD,${hidden},`,
    ).join("\r\n")}`;
    const result = parseCatalogCsv(csv);
    assert.equal(result.rows, null);
    assert.ok(result.errors.includes("Hidden must be exactly false; hiding products is not supported."));
  }
});
