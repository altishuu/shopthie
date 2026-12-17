import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeFulfillment,
  parseFulfillmentMutation,
} from "../../src/modules/fulfillment/policy.ts";

const user = "00000000-0000-4000-8000-000000000001";
const order = "00000000-0000-4000-8000-000000000002";
const task = "00000000-0000-4000-8000-000000000003";
const transaction = "00000000-0000-4000-8000-000000000005";
const delivery = {
  subdivision_code: null,
  subdivision_text: "California",
  recipient: "Test Buyer",
  line1: "12 Test Lane",
  line2: null,
  locality: "Test City",
  postal_code: "90001",
  country_code: "US",
};
const line = {
  productId: "google-pixel-8",
  variantId: "google-pixel-8-128gb",
  name: "Pixel 8",
  option: "128 GB",
  quantity: 1,
  unitMinor: 54900,
};
function snapshot(status = "delivered") {
  const customerStatus = status === "open" || status === "assigned" ? "placed" : status;
  return {
    session: user,
    tasks: [
      {
        id: task,
        orderId: order,
        assignedTo: user,
        status,
        revision: 3,
        placedAt: "2026-12-18T00:00:00Z",
        customerStatus,
        delivery,
        lines: [line],
        totalMinor: 54900,
        payment: "pay_on_delivery",
        transactions: [
          {
            id: transaction,
            kind: "sale",
            amountMinor: 54900,
            payment: "pay_on_delivery",
            createdAt: "2026-12-18T00:00:00Z",
          },
        ],
      },
    ],
    report: {
      salesMinor: 54900,
      collectedMinor: 54900,
      cancelledMinor: 0,
      returnedMinor: 0,
      refundedMinor: 0,
      orderCount: 1,
    },
  };
}
test("fulfillment decoder accepts customer-visible lifecycle states and exact report totals", () => {
  const extra = snapshot();
  assert.equal(
    decodeFulfillment({
      ...extra,
      tasks: [{ ...extra.tasks[0], delivery: { ...delivery, label: "Private" } }],
    }),
    null,
  );
  for (const status of [
    "open",
    "assigned",
    "placed",
    "processing",
    "packed",
    "out_for_delivery",
    "delivered",
    "cancelled",
    "returned",
  ])
    assert.equal(decodeFulfillment(snapshot(status))?.tasks[0].status, status);
  assert.equal(
    decodeFulfillment({ ...snapshot(), tasks: [{ ...snapshot().tasks[0], totalMinor: 1 }] }),
    null,
  );
  assert.equal(
    decodeFulfillment({ ...snapshot(), tasks: [{ ...snapshot().tasks[0], customerId: user }] }),
    null,
  );
  assert.equal(
    decodeFulfillment({
      ...snapshot(),
      tasks: [
        {
          ...snapshot().tasks[0],
          transactions: [{ ...snapshot().tasks[0].transactions[0], kind: "charge" }],
        },
      ],
    }),
    null,
  );
});
test("seed 0x5eed: nullable destinations and totals across the persisted order range", () => {
  let seed = 0x5eed;
  const draw = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (let trial = 0; trial < 80; trial++) {
    const value = snapshot();
    const row = value.tasks[0];
    row.lines = Array.from({ length: trial ? 1 + (draw() % 100) : 100 }, (_, index) => ({
      ...line,
      variantId: `option-${index}`,
      quantity: trial ? 1 + (draw() % 5) : 5,
      unitMinor: trial ? draw() % 10000000 : 9999999,
    }));
    row.totalMinor = row.lines.reduce((sum, l) => sum + l.quantity * l.unitMinor, 0);
    row.transactions[0].amountMinor = row.totalMinor;
    value.report.salesMinor = row.totalMinor * 1001;
    value.report.orderCount = 1001;
    const destination = {
      ...delivery,
      country_code: "AF",
      postal_code: null,
      locality: draw() % 2 ? null : "Town",
      subdivision_text: "Region",
      line2: "Unit 42",
    };
    assert.ok(
      decodeFulfillment({ ...value, tasks: [{ ...row, delivery: destination }] }),
      `trial ${trial}`,
    );
    row.totalMinor++;
    assert.equal(decodeFulfillment(value), null);
  }
});
test("fulfillment mutation parser requires a bound operation and canonical IDs", () => {
  const form = new FormData();
  form.set("kind", "transition");
  form.set("order", order);
  form.set("task", task);
  form.set("next", "packed");
  form.set("key", "retry-key");
  assert.deepEqual(parseFulfillmentMutation(form), {
    kind: "transition",
    order,
    task,
    next: "packed",
    key: "retry-key",
  });
  form.set("next", "delivered");
  assert.equal(parseFulfillmentMutation(form), null);
  form.set("next", "packed");
  for (const invalid of [" ", "white space", "a\n", "a".repeat(121)]) {
    form.set("key", invalid);
    assert.equal(parseFulfillmentMutation(form), null);
  }
  form.set("key", "retry-key");
  form.set("task", "not-an-id");
  assert.equal(parseFulfillmentMutation(form), null);
});
