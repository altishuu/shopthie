import test from "node:test";
import assert from "node:assert/strict";
import { products } from "../../src/data/products.ts";
import {
  cartSubtotal,
  commerceReducer,
  projectBag,
  serializeCommerce,
  type CommerceState,
} from "../../src/lib/cart.ts";
import { createCommercePersistence } from "../../src/lib/commerce-persistence.ts";

import * as service from "../../src/modules/product-catalog/service.ts";
import { decodeInventory, parseCount } from "../../src/modules/product-catalog/inventory.ts";
test("a count and its history are bound to a published option, not forged fields or cross-option IDs", () => {
  const data = products.flatMap((p) =>
    p.variants.map((v) => ({
      product_id: p.id,
      variant_id: v.id,
      name: p.name,
      quantity: 0,
      revision: 0,
      history: [],
    })),
  );
  const event = {
    quantity: 9,
    revision: 1,
    reason: "received",
    recorded_at: "2030-01-01T01:20:30+00:00",
  };
  const first = { ...data[0], quantity: 9, revision: 1, history: [event] };
  const decode = (row: unknown) => decodeInventory([row, ...data.slice(1)]);
  assert.equal(decode(first)?.[0].history[0].quantity, 9);
  for (const reason of ["order_placed", "order_cancelled"]) {
    assert.equal(
      decode({ ...first, history: [{ ...event, reason }] })?.[0].history[0].reason,
      reason,
    );
  }
  for (const bad of [
    { ...first, actor_id: "unneeded" },
    { ...first, history: [] },
    { ...first, quantity: 12 },
    { ...first, history: [{ ...event, reason: "toString" }] },
    { ...first, variant_id: data[1].variant_id },
    data[1],
  ])
    assert.equal(decode(bad), null);
  const form = new FormData();
  for (const [k, v] of Object.entries({
    id: first.product_id,
    variant: first.variant_id,
    quantity: "999999",
    revision: "0",
    reason: "received",
  }))
    form.set(k, v);
  assert.equal(parseCount(form)?.p_quantity, 999999);
  for (const [k, v] of [
    ["quantity", "1000000"],
    ["quantity", "-1"],
    ["quantity", "1.2"],
    ["quantity", "2\n"],
    ["variant", "standard"],
    ["reason", "constructor"],
    ["reason", "order_placed"],
    ["reason", "order_cancelled"],
    ["quantity", "01"],
    ["revision", "-1"],
    ["role", "owner"],
  ]) {
    const prev = form.get(k);
    form.set(k, v);
    assert.equal(parseCount(form), null);
    if (prev !== null) form.set(k, prev);
    else form.delete(k);
  }
  form.append("id", first.product_id);
  assert.equal(parseCount(form), null);
});
const base = products.find((p) => p.id === "google-pixel-8")!;
const rows = products.map(({ id, name, description, priceMinor, currency, variants }) => ({
  id,
  name,
  description,
  price_minor: priceMinor,
  currency,
  omitted_specs: [],
  stock: Object.fromEntries(variants.map((v) => [v.id, 0])),
}));

test("live projection rejects missing, extraneous or uncapped data and never decorates a tombstone (seed 123)", () => {
  const published = {
    ...rows[0],
    id: "new-speaker",
    description: "An original description.",
    brand: "Studio",
    category: "speakers",
    demo_stock: 0,
    stock: { standard: 4 },
  };
  const parsed = service.readInventorySnapshot([...rows, published]);
  assert.ok(parsed);
  assert.equal(parsed.at(-1)?.variants[0].availableStock, 4);
  assert.equal(parsed[0].variants[0].availableStock, 0);
  assert.doesNotMatch(parsed[0].description, /mock USD price and stock/i);
  const orderable = service.readInventorySnapshot([...rows, published], true)!;
  for (const p of orderable) assert.doesNotMatch(p.description, /demo |not a live offer/i);
  assert.equal(orderable.at(-1)?.description, published.description);
  assert.equal(parsed.at(-1)?.description, published.description);
  assert.equal(
    service.readInventorySnapshot([{ id: rows[0].id, hidden: true }, ...rows.slice(1)])?.length,
    rows.length - 1,
  );
  for (const bad of [
    { id: rows[0].id, hidden: true, stock: {} },
    { ...rows[0], revision: 1 },
    { ...rows[0], stock: {} },
    { ...rows[0], stock: { ...rows[0].stock, standard: 1 } },
    null,
  ])
    assert.equal(service.readInventorySnapshot([bad, ...rows.slice(1)]), null);
  let seed = 123;
  for (let i = 0; i < 80; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const count = (seed % 20) - 7;
    const result = service.readInventorySnapshot([
      ...rows,
      { ...published, stock: { standard: count } },
    ]);
    assert.equal(
      result?.at(-1)?.variants[0].availableStock,
      count >= 0 && count <= 5 ? count : undefined,
    );
  }
  for (const bad of [null, undefined, "2", true, 2.1, NaN])
    assert.equal(
      service.readInventorySnapshot([...rows, { ...published, stock: { standard: bad } }]),
      null,
    );
});
const line = { productId: base.id, variantId: base.variants[0].id, quantity: 5 };
const catalog = (availableStock: number) => [
  { ...base, variants: base.variants.map((v) => ({ ...v, availableStock })) },
];
test("latest available units constrain queued adds and subtotals, not saved intent (seed 707)", async () => {
  let seed = 707;
  let available = 0;
  const initial = { cart: [line], wishlist: [] };
  let raw = serializeCommerce(initial);
  let state: CommerceState = initial;
  const controller = createCommercePersistence({
    products: products,
    activeProducts: () => catalog(available),
    storage: {
      read: () => raw,
      write: (s) => {
        raw = s;
      },
    },
    onState: (s) => {
      state = s;
    },
    onStorageError: () => assert.fail(),
  });
  for (let i = 0; i < 80; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const pending = controller.send({ type: "add", ...line });
    available = seed % 6;
    await pending;
    assert.equal(cartSubtotal(state.cart, catalog(available)), available * base.priceMinor);
    assert.deepEqual(projectBag(state.cart, catalog(available)), [
      { ...line, quantity: available, savedQuantity: 5 },
    ]);
    await controller.send({ type: "step-quantity", ...line, delta: 1 });
    assert.deepEqual(state.cart, [line]);
    await controller.send({ type: "wishlist", productId: base.id });
    assert.deepEqual(state.cart, [line]);
  }
  available = 0;
  await controller.send({ type: "remove", ...line });
  assert.deepEqual(state.cart, []);
  await controller.send({ type: "add", ...line });
  assert.deepEqual(state.cart, []);
  available = 2;
  await controller.send({ type: "add", ...line });
  assert.deepEqual(state.cart, [{ ...line, quantity: 2 }]);
  assert.deepEqual(
    commerceReducer(initial, { type: "step-quantity", ...line, delta: -1 }, catalog(2)).cart,
    [{ ...line, quantity: 1 }],
  );
});
