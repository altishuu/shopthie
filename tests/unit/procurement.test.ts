import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeProcurement,
  parseProcurementMutation,
} from "../../src/modules/procurement/policy.ts";

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

test("procurement mutation parsers bind exact private fields and preserve empty supplier IDs for create", () => {
  const supplier = form({
    kind: "supplier",
    id: "",
    revision: "0",
    name: "Northwind",
    contact: "buyer@example.test",
    address: "Test address",
    archived: "false",
  });
  assert.deepEqual(parseProcurementMutation(supplier), {
    kind: "supplier",
    id: null,
    revision: 0,
    name: "Northwind",
    contact: "buyer@example.test",
    address: "Test address",
    archived: false,
  });
  supplier.set("$ACTION_ID_fixture", "");
  assert.equal(parseProcurementMutation(supplier)?.kind, "supplier");
  supplier.set("role", "owner");
  assert.equal(parseProcurementMutation(supplier), null);
  supplier.delete("role");
  supplier.set("archived", "true");
  assert.equal(parseProcurementMutation(supplier), null);
  supplier.set("archived", "false");
  supplier.append("name", "duplicate");
  assert.equal(parseProcurementMutation(supplier), null);
});

test("seed 170908: every sourcing edit keeps its exact live product, option, supplier and revision", () => {
  let seed = 170908;
  const next = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0);
  for (let i = 0; i < 100; i++) {
    const productId = `product-${next()}`,
      variantId = `option-${next()}`,
      revision = next() % 1000;
    const supplierId = "00000000-0000-4000-8000-000000000002";
    const data = form({
      kind: "source",
      option: `${productId}:${variantId}`,
      supplier_id: supplierId,
      revision: String(revision),
      supplier_sku: "SKU",
      cost_minor: "45",
      lead_days: "4",
      minimum: "1",
    });
    assert.deepEqual(parseProcurementMutation(data), {
      kind: "source",
      productId,
      variantId,
      supplierId,
      revision,
      sku: "SKU",
      cost: 45,
      leadDays: 4,
      minimum: 1,
    });
    data.append("option", `other:${variantId}`);
    assert.equal(parseProcurementMutation(data), null);
    data.set("option", `${productId}:${variantId}:extra`);
    assert.equal(parseProcurementMutation(data), null);
  }
});

test("seed 170909: each order quantity is bound to its own positive source revision", () => {
  let seed = 170909;
  const next = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0);
  const supplierId = "00000000-0000-4000-8000-000000000001";
  for (let i = 0; i < 60; i++) {
    const order = form({ kind: "order", supplier_id: supplierId, reference: "PO" });
    const lines = Array.from({ length: 2 + (next() % 5) }, () => ({
      product_id: "phone",
      variant_id: `v-${next()}`,
      quantity: 1 + (next() % 999999),
      source_revision: 1 + (next() % 2147483647),
    }));
    for (const line of lines) order.set(`qty:phone:${line.variant_id}`, String(line.quantity));
    assert.equal(parseProcurementMutation(order), null);
    for (const line of [...lines].reverse())
      order.set(`revision:phone:${line.variant_id}`, String(line.source_revision));
    order.set("qty:phone:unused", "");
    order.set("revision:phone:unused", "10");
    assert.deepEqual(parseProcurementMutation(order), {
      kind: "order",
      supplierId,
      reference: "PO",
      lines,
    });
    const field = `revision:phone:${lines[next() % lines.length].variant_id}`;
    order.append(field, "1");
    assert.equal(parseProcurementMutation(order), null);
    for (const bad of ["0", "-1", "1.5", "01", "2147483648", ""]) {
      order.set(field, bad);
      assert.equal(parseProcurementMutation(order), null);
    }
    order.delete(field);
    assert.equal(parseProcurementMutation(order), null);
  }
});

test("multi-line orders and receipts reject duplicate keys, empty or malformed quantities and forged prices", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const order = form({
    kind: "order",
    supplier_id: id,
    reference: "PO-1",
    "qty:phone:small": "2",
    "qty:phone:large": "3",
    "revision:phone:small": "7",
    "revision:phone:large": "1",
  });
  assert.deepEqual(parseProcurementMutation(order), {
    kind: "order",
    supplierId: id,
    reference: "PO-1",
    lines: [
      { product_id: "phone", variant_id: "small", quantity: 2, source_revision: 7 },
      { product_id: "phone", variant_id: "large", quantity: 3, source_revision: 1 },
    ],
  });
  order.set("cost_minor", "1");
  assert.equal(parseProcurementMutation(order), null);
  const key = `qty:${id}`;
  const receipt = form({ kind: "receipt", order_id: id, receipt_key: "A", [key]: "3" });
  assert.deepEqual(parseProcurementMutation(receipt), {
    kind: "receipt",
    orderId: id,
    receiptKey: "A",
    lines: [{ line_id: id, quantity: 3 }],
  });
  receipt.append(key, "3");
  assert.equal(parseProcurementMutation(receipt), null);
  for (const invalid of ["", "0", "-1", "1e2", "1.3", " 2", "1000000"]) {
    receipt.set(key, invalid);
    assert.equal(parseProcurementMutation(receipt), null);
  }
});

test("procurement decoder rejects expanded or malformed private projections without exposing partial data", () => {
  const baseSupplier = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Northwind",
    name_key: "northwind",
    contact: "private",
    address: "private",
    archived: false,
    revision: 0,
    created_at: "2030-01-01T00:00:00Z",
    updated_at: "2030-01-01T00:00:00Z",
  };
  const base = { options: [], suppliers: [baseSupplier], sourcing: [], orders: [] };
  assert.deepEqual(decodeProcurement(base)?.suppliers[0].name, "Northwind");
  assert.equal(
    decodeProcurement({ ...base, suppliers: [{ ...baseSupplier, secret: "leak" }] }),
    null,
  );
  assert.equal(
    decodeProcurement({ ...base, suppliers: [{ ...baseSupplier, revision: -1 }] }),
    null,
  );
});
