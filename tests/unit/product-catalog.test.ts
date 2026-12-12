import assert from "node:assert/strict";
import { test } from "node:test";
import { products } from "../../src/data/products.ts";
import { cartSubtotal, parseCommerce, serializeCommerce } from "../../src/lib/cart.ts";
import {
  applyCatalog,
  parseEdit,
  parseSpecificationEdit,
  parseVisibility,
  readCatalogRows,
} from "../../src/modules/product-catalog/service.ts";

const rows = products.map(({ id, name, description, priceMinor, currency }) => ({
  id,
  name,
  description,
  price_minor: priceMinor,
  currency,
  omitted_specs: [],
}));

test("managed snapshot must cover all and only immutable fixture IDs with public fields", () => {
  assert.deepEqual(applyCatalog(readCatalogRows(rows, false)!), products);
  assert.equal(readCatalogRows(rows.slice(1), false), null);
  assert.equal(readCatalogRows([rows[0], ...rows.slice(0, -1)], false), null);
  assert.equal(readCatalogRows([{ ...rows[0], revision: 1 }, ...rows.slice(1)], false), null);
  assert.equal(readCatalogRows([{ ...rows[0], currency: "CAD" }, ...rows.slice(1)], false), null);
  assert.equal(readCatalogRows([{ ...rows[0], price_minor: 1.5 }, ...rows.slice(1)], false), null);
});

test("the managed snapshot maps newly published products without inventing photos or specs", () => {
  const published = {
    id: "fixture-speaker",
    name: "Fixture Speaker",
    description: "Local demo.",
    price_minor: 1234,
    currency: "USD",
    omitted_specs: [],
    category: "speakers",
    brand: "Fixture",
    demo_stock: 2,
  };
  assert.equal(readCatalogRows([...rows, published], false), null);
  const decoded = readCatalogRows([...rows, published], false, true);
  assert.ok(decoded);
  const product = applyCatalog(decoded).at(-1)!;
  assert.equal(product.slug, published.id);
  assert.equal(product.images[0].alt, "No product photograph available");
  assert.deepEqual(product.variants, [
    { id: "standard", label: "Standard", demoStock: 2, imageIndex: 0 },
  ]);
  assert.deepEqual(product.specificationSources, []);
  for (const extra of [
    { category: "unknown" },
    { demo_stock: 6 },
    { brand: "" },
    { hidden: true },
    { omitted_specs: ["chip"] },
    { id: "fixture-speaker\n" },
    { private_note: "draft" },
  ])
    assert.equal(readCatalogRows([...rows, { ...published, ...extra }], false, true), null);
  assert.equal(readCatalogRows([published, ...rows.slice(1)], false, true), null);
  assert.deepEqual(
    applyCatalog(readCatalogRows([...rows, { id: published.id, hidden: true }], false, true)!),
    products,
  );
});

test("managed omissions mask only sourced headphone fields and preserve commerce data", () => {
  const effective = applyCatalog(
    readCatalogRows([{ ...rows[0], omitted_specs: ["chip"] }, ...rows.slice(1)], false)!,
  );
  const [base] = products;
  assert.equal(base.category, "headphones");
  assert.deepEqual(effective, [
    { ...base, headphoneSpecifications: { ...base.headphoneSpecifications, chip: null } },
    ...products.slice(1),
  ]);
  assert.equal(base.headphoneSpecifications.chip, "Apple H1 in each ear cup");
  for (const omitted_specs of [
    null,
    "chip",
    ["chip", "chip"],
    ["battery"],
    ["invented"],
    [null],
    ["noise_control", "chip"],
  ]) {
    assert.equal(readCatalogRows([{ ...rows[0], omitted_specs }, ...rows.slice(1)], false), null);
  }
  assert.equal(
    readCatalogRows(
      rows.map((row) => (row.id === "google-pixel-8" ? { ...row, omitted_specs: ["chip"] } : row)),
      false,
    ),
    null,
  );
  const { omitted_specs: missing, ...legacy } = rows[0];
  assert.deepEqual(missing, []);
  assert.equal(readCatalogRows([legacy, ...rows.slice(1)], false), null);
  assert.equal(
    readCatalogRows(
      rows.map((row) => ({ ...row, revision: 0, hidden: false })),
      true,
    )?.length,
    rows.length,
  );
});

test("specification edits accept only explicit publication choices for verified model fields", () => {
  const form = new FormData();
  form.set("id", rows[0].id);
  form.set("revision", "2");
  form.set("chip", "omit");
  assert.equal(parseSpecificationEdit(form), null);
  form.set("noise_control", "list");
  assert.deepEqual(parseSpecificationEdit(form), {
    id: rows[0].id,
    revision: 2,
    omittedSpecs: ["chip"],
  });
  form.set("battery", "list");
  assert.equal(parseSpecificationEdit(form), null);
  form.delete("battery");
  form.set("noise_control", "invented claim");
  assert.equal(parseSpecificationEdit(form), null);
  form.set("noise_control", "list");
  form.append("chip", "list");
  assert.equal(parseSpecificationEdit(form), null);
  form.set("chip", "list");
  form.set("id", "google-pixel-8");
  assert.equal(parseSpecificationEdit(form), null);
});

test("an existing saved bag and wishlist survive a display edit with updated money", () => {
  const [{ id, variants }] = products;
  const saved = serializeCommerce({
    cart: [{ productId: id, variantId: variants[0].id, quantity: 2 }],
    wishlist: [id],
  });
  const effective = applyCatalog(
    readCatalogRows(
      [{ ...rows[0], name: "Renamed", price_minor: 12345 }, ...rows.slice(1)],
      false,
    )!,
  );
  const restored = parseCommerce(saved, effective);
  assert.equal(serializeCommerce(restored), saved);
  assert.equal(cartSubtotal(restored.cart, effective), 24690);
  assert.deepEqual(effective[0], { ...products[0], name: "Renamed", priceMinor: 12345 });
});

test("an explicit tombstone is valid, but a missing or leaky row is not", () => {
  const hidden = { id: rows[0].id, hidden: true };
  assert.deepEqual(
    applyCatalog(readCatalogRows([hidden, ...rows.slice(1)], false)!),
    products.slice(1),
  );
  assert.deepEqual(
    applyCatalog(
      readCatalogRows(
        rows.map(({ id }) => ({ id, hidden: true })),
        false,
      )!,
    ),
    [],
  );
  for (const row of [
    { ...hidden, name: rows[0].name },
    { ...hidden, hidden: false },
    { ...hidden, id: "unknown" },
  ]) {
    assert.equal(readCatalogRows([row, ...rows.slice(1)], false), null);
  }
});

test("visibility requires one known ID, one bounded revision and an explicit target", () => {
  const form = new FormData();
  form.set("id", rows[0].id);
  form.set("revision", "2147483647");
  form.set("visibility", "hidden");
  assert.deepEqual(parseVisibility(form), { id: rows[0].id, revision: 2147483647, hidden: true });
  form.set("visibility", "visible");
  assert.equal(parseVisibility(form)?.hidden, false);
  form.set("revision", "2147483648");
  assert.equal(parseVisibility(form), null);
  form.set("revision", "1");
  form.append("visibility", "hidden");
  assert.equal(parseVisibility(form), null);
});

test("only bounded decimal USD input is converted to exact integer cents", () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    id: rows[0].id,
    revision: "0",
    name: " A name ",
    description: " A description ",
    price: "0.29",
  }))
    form.set(key, value);
  assert.deepEqual(parseEdit(form), {
    id: rows[0].id,
    revision: 0,
    name: "A name",
    description: "A description",
    priceMinor: 29,
  });
  for (const invalid of ["", "1.234", "-0.50", "1e2", "0x10", "1,000.00", "$2.00", "100000.00"]) {
    form.set("price", invalid);
    assert.equal(parseEdit(form), null, invalid);
  }
  form.set("price", "12.5");
  assert.equal(parseEdit(form)?.priceMinor, 1250);
  form.append("price", "999");
  assert.equal(parseEdit(form), null);
});
