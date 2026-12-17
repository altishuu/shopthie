import assert from "node:assert/strict";
import test from "node:test";
import { products } from "../../src/data/products.ts";
import { createCommercePersistence } from "../../src/lib/commerce-persistence.ts";
import { serializeCommerce } from "../../src/lib/cart.ts";
import { decodeOrders, validCommand } from "../../src/modules/orders/policy.ts";
import { getCountry } from "../../src/modules/geography/catalog.ts";

const key = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const line = { productId: "google-pixel-8", variantId: "google-pixel-8-128gb", quantity: 2 };
const hidden = { productId: "not-in-catalog", variantId: "standard", quantity: 1 };
test("order mode must be explicit, pinned and backed by a managed live catalog", async () => {
  const config = async (mode: string, inventory: string, orders: string) => {
    process.env.SHOPTHIE_CATALOG_MODE = mode;
    process.env.SHOPTHIE_INVENTORY_MODE = inventory;
    process.env.SHOPTHIE_ORDERS = orders;
    return (await import(`../../next.config.ts?order-test=${mode}-${inventory}-${orders}`)).default;
  };
  const original = { ...process.env };
  try {
    await assert.rejects(config("fixture", "demo", "1"), /Orders/);
    await assert.rejects(config("managed", "demo", "1"), /Orders/);
    await assert.rejects(config("managed", "live", "yes"), /Orders/);
    assert.equal((await config("managed", "live", "1")).env.SHOPTHIE_ORDERS, "1");
    assert.equal((await config("managed", "live", "0")).env.SHOPTHIE_ORDERS, "0");
  } finally {
    process.env = original;
  }
});
test("silent storage failure cannot produce an unrepeatable checkout or tag a different bag", async () => {
  const raw = serializeCommerce({ cart: [line], wishlist: [] });
  let writes = 0;
  const store = createCommercePersistence({
    products,
    storage: {
      read: () => raw,
      write() {
        writes++;
      },
    },
    onState() {},
    onStorageError() {},
    locks: { request: async (_, __, run) => run() },
  });
  assert.equal(await store.prepareOrder([{ ...line, quantity: 1 }], key), null);
  assert.equal(writes, 0);
  assert.equal(await store.prepareOrder([line], key), null);
});
test("only exact reviewed terms and internally consistent private receipts are accepted", () => {
  const lines = [{ ...line, name: "Pixel 8", option: "128 GB", unitMinor: 54900 }];
  const intent = {
    session: key,
    key: other,
    address: key,
    revision: 1,
    payment: "pay_on_delivery",
    lines,
  };
  assert.equal(validCommand(intent), true);
  for (const patch of [
    { session: "" },
    { address: null },
    { payment: "paid" },
    { revision: 0 },
    { customer: key },
    { lines: [...lines, ...lines] },
    { lines: [{ ...lines[0], unitMinor: 1.25 }] },
  ])
    assert.equal(validCommand({ ...intent, ...patch }), false);
  const delivery = {
    id: key,
    label: null,
    recipient: "Test Buyer",
    line1: "Test Lane",
    line2: null,
    country_code: "US",
    subdivision_code: null,
    subdivision_text: "California",
    locality: "Test City",
    postal_code: "90001",
    is_default: false,
  };
  const order = {
    id: key,
    key: other,
    delivery,
    lines,
    status: "placed",
    payment: "pay_on_delivery",
    placedAt: "2026-12-17T00:00:00Z",
    cancelledAt: null,
    totalMinor: 109800,
    currency: "USD",
    deliveryMinor: 0,
    taxMinor: 0,
  };
  const book = { revision: 1, addresses: [delivery] };
  const decode = (...orders: unknown[]) => decodeOrders({ session: key, book, orders }, getCountry);
  assert.equal(decode(order)?.orders[0].totalMinor, 109800);
  assert.equal(decode(order, order), null);
  for (const patch of [
    { customer_id: other },
    { delivery: null },
    { payment: "paid" },
    { status: "cancelled" },
    { currency: "EUR" },
    { taxMinor: 1 },
    { totalMinor: 1 },
    { lines: [] },
  ])
    assert.equal(decode({ ...order, ...patch }), null);
});
test("retry shares one opaque bag key and a late receipt never clears a newer edit (seed 1909)", async () => {
  let seed = 1909;
  let raw = "";
  const make = () =>
    createCommercePersistence({
      products,
      activeProducts: () => [
        { id: line.productId, variants: [{ id: line.variantId, demoStock: 5, availableStock: 2 }] },
      ],
      preserveAuthored: true,
      storage: {
        read: () => raw,
        write: (s) => {
          raw = s;
        },
      },
      onState() {},
      onStorageError() {
        assert.fail();
      },
      locks: { request: async (_, __, run) => run() },
    });
  const a = make(),
    b = make();
  for (let i = 0; i < 50; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const saved = { ...line, quantity: 2 + (seed % 4) };
    raw = serializeCommerce({ cart: [saved, hidden], wishlist: [] });
    assert.equal(await a.prepareOrder([line], key), key);
    await b.send({ type: "wishlist", productId: line.productId });
    assert.equal(await b.prepareOrder([line], other), key);
    assert.deepEqual(JSON.parse(raw), {
      version: 1,
      cart: [saved, hidden],
      wishlist: [line.productId],
      checkoutKey: key,
    });
    if (i % 2 === 0) await b.send({ type: "quantity", ...line, quantity: 1 });
    await a.send({ type: "settle-order", key, lines: [line] });
    await a.send({ type: "settle-order", key, lines: [line] });
    const remaining = i % 2 === 0 ? 1 : saved.quantity - 2;
    assert.deepEqual(JSON.parse(raw), {
      version: 1,
      cart: [...(remaining ? [{ ...line, quantity: remaining }] : []), hidden],
      wishlist: [line.productId],
    });
  }
});
test("no order without a persisted retry key and enough saved units", async () => {
  const make = (raw: string) =>
    createCommercePersistence({
      products,
      storage: {
        read: () => raw,
        write: () => {
          throw Error();
        },
      },
      onState() {},
      onStorageError() {},
      locks: { request: async (_, __, run) => run() },
    });
  assert.equal(
    await make(serializeCommerce({ cart: [line], wishlist: [] })).prepareOrder([line], key),
    null,
  );
  assert.equal(
    await make(serializeCommerce({ cart: [], wishlist: [] })).prepareOrder([line], key),
    null,
  );
});
