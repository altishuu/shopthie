import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { decodeInventory, reasons } from "../../src/modules/product-catalog/inventory.ts";
import { decodeFulfillment } from "../../src/modules/fulfillment/policy.ts";
import {
  change,
  claims,
  target,
  targetFactor,
  candidate,
  directory,
  fixture,
  owner,
  session,
  bootstrap,
  type DB,
} from "./staff-management-fixture.ts";

const key = "00000000-0000-4000-8000-000000000200";
const address = "00000000-0000-4000-8000-000000000201";
const line = {
  productId: "google-pixel-8",
  variantId: "google-pixel-8-128gb",
  name: "Pixel 8",
  option: "128 GB",
  quantity: 1,
  unitMinor: 54900,
};
async function value<T = unknown>(db: DB, sql: string, args: unknown[] = []) {
  return (await db.query<{ v: T }>(`select (select ${sql}) v`, args)).rows[0].v;
}
const migration = "20261218020000_fulfillment.sql";
async function database(t: test.TestContext, upgrade = false) {
  const db = await fixture({ zero: true });
  t.after(() => db.close());
  for (const file of (await readdir(directory))
    .filter((n) => n > candidate && (!upgrade || n < migration))
    .sort())
    await db.exec(await readFile(new URL(file, directory), "utf8"));
  await db.exec(`update shopthie_private.app_modules set enabled=true where id in ('product_catalog','inventory','orders','fulfillment');
insert into shopthie_private.address_books values ('${owner}',1);
insert into shopthie_private.addresses(id,user_id,recipient,line1,country_code,subdivision_code,locality,postal_code) values ('${address}','${owner}','Test Buyer','12 Test Lane','US',(select code from shopthie_private.address_subdivisions where country_code='US' order by code limit 1),'Test City','90001');
insert into shopthie_private.inventory_adjustments(product_id,variant_id,revision,quantity,reason,actor_id,recorded_at)
values ('google-pixel-8','google-pixel-8-128gb',1,2,'initial_count','${owner}',now()); set role authenticated`);
  return db;
}
const place = (db: DB, checkoutKey = key) =>
  value<{ id: string }>(db, "public.shopthie_order_place($1,$2,$3,$4,$5,$6)", [
    session,
    checkoutKey,
    address,
    1,
    "pay_on_delivery",
    JSON.stringify([line]),
  ]);
const read = (db: DB) =>
  value<{
    tasks: {
      id: string;
      orderId: string;
      status: string;
      assignedTo: string | null;
      transactions: { kind: string; amountMinor: number }[];
    }[];
    report: {
      salesMinor: number;
      collectedMinor: number;
      returnedMinor: number;
      refundedMinor: number;
    };
  }>(db, "public.shopthie_fulfillment_read($1,$2)", [session, 0]);

test("populated upgrade projects placed and cancelled orders without touching stock", async (t) => {
  const db = await database(t, true);
  const first = await place(db);
  const second = await place(db, address);
  await value(db, "public.shopthie_order_cancel($1,$2)", [session, second.id]);
  await db.exec("reset role");
  const stock = () =>
    value(db, "jsonb_agg(a order by revision) from shopthie_private.inventory_adjustments a");
  const before = await stock();
  await db.exec(await readFile(new URL(migration, directory), "utf8"));
  assert.deepEqual(await stock(), before);
  await db.exec("update shopthie_private.app_modules set enabled=true where id='fulfillment'");
  await bootstrap(db);
  const { tasks, report } = await read(db);
  assert.deepEqual(
    tasks.map((t) => [t.orderId, t.status, t.transactions.map((n) => n.kind)]),
    [
      [second.id, "cancelled", ["sale", "cancellation"]],
      [first.id, "open", ["sale"]],
    ],
  );
  assert.equal(report.salesMinor, 109800);
});

test("fulfillment queue is permission checked and reconciles sale, collection, return and refund history", async (t) => {
  const db = await database(t);
  const receipt = await place(db);
  await db.exec("reset role");
  await bootstrap(db);
  assert.ok(receipt.id);
  const initial = await read(db);
  assert.equal(initial.tasks.length, 1);
  assert.equal(initial.tasks[0].orderId, receipt.id);
  assert.equal(initial.tasks[0].status, "open");
  assert.deepEqual(
    initial.tasks[0].transactions.map(({ kind, amountMinor }) => ({ kind, amountMinor })),
    [{ kind: "sale", amountMinor: 54900 }],
  );
  assert.deepEqual(initial.report, {
    salesMinor: 54900,
    collectedMinor: 0,
    returnedMinor: 0,
    refundedMinor: 0,
    cancelledMinor: 0,
    orderCount: 1,
  });
  const task = initial.tasks[0].id;
  assert.deepEqual(
    await value(db, "public.shopthie_fulfillment_claim($1,$2,$3,$4)", [session, 0, task, key]),
    { id: task },
  );
  assert.deepEqual(
    await value(db, "public.shopthie_fulfillment_transition($1,$2,$3,$4,$5,$6)", [
      session,
      0,
      receipt.id,
      task,
      "processing",
      key,
    ]),
    { id: receipt.id, status: "processing" },
  );
  for (const status of ["packed", "out_for_delivery"]) {
    assert.deepEqual(
      await value(db, "public.shopthie_fulfillment_transition($1,$2,$3,$4,$5,$6)", [
        session,
        0,
        receipt.id,
        task,
        status,
        key,
      ]),
      { id: receipt.id, status },
    );
  }
  assert.deepEqual(
    await value(db, "public.shopthie_fulfillment_collect($1,$2,$3,$4,$5)", [
      session,
      0,
      receipt.id,
      task,
      key,
    ]),
    { id: receipt.id, status: "delivered" },
  );
  assert.deepEqual(
    await value(db, "public.shopthie_fulfillment_collect($1,$2,$3,$4,$5)", [
      session,
      0,
      receipt.id,
      task,
      key,
    ]),
    { id: receipt.id, status: "delivered" },
  );
  assert.deepEqual(
    await value(db, "public.shopthie_order_return_refund($1,$2,$3,$4,$5)", [
      session,
      0,
      receipt.id,
      task,
      key,
    ]),
    { id: receipt.id, status: "returned" },
  );
  const final = await read(db);
  const stock = decodeInventory(
    await value(db, "public.shopthie_inventory_editor($1,0)", [session]),
  );
  assert.equal(
    stock?.find((row) => row.variant === line.variantId)?.history[0].reason,
    "order_returned",
  );
  assert.equal(Object.hasOwn(reasons, "order_returned"), false);
  assert.deepEqual(final.report, {
    salesMinor: 54900,
    collectedMinor: 54900,
    cancelledMinor: 0,
    returnedMinor: 54900,
    refundedMinor: 54900,
    orderCount: 1,
  });
  assert.deepEqual(
    final.tasks.map(({ id, orderId, status, assignedTo }) => ({ id, orderId, status, assignedTo })),
    [{ id: task, orderId: receipt.id, status: "returned", assignedTo: owner }],
  );
  await db.exec("reset role");
  assert.equal(
    await value(db, "count(*)::int from shopthie_private.order_transactions where order_id=$1", [
      receipt.id,
    ]),
    4,
  );
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.inventory_adjustments where order_id=$1 and reason='order_returned'",
      [receipt.id],
    ),
    1,
  );
  assert.deepEqual(
    (
      await value<{ kind: string; amountMinor: number; details: Record<string, unknown> }[]>(
        db,
        "jsonb_agg(jsonb_build_object('kind',kind,'amountMinor',amount_minor,'details',details) order by created_at) from shopthie_private.order_transactions where order_id=$1",
        [receipt.id],
      )
    ).map(({ kind, amountMinor, details }) => ({ kind, amountMinor, details })),
    [
      { kind: "sale", amountMinor: 54900, details: { payment: "pay_on_delivery" } },
      { kind: "collection", amountMinor: 54900, details: { payment: "pay_on_delivery" } },
      { kind: "return", amountMinor: 54900, details: { full: true } },
      {
        kind: "refund",
        amountMinor: 54900,
        details: { payment: "pay_on_delivery", money_moved: false },
      },
    ],
  );
  await assert.rejects(
    db.query("update shopthie_private.order_transactions set amount_minor=1 where order_id=$1", [
      receipt.id,
    ]),
  );
});

const sid = "00000000-0000-4000-8000-000000000022";
const admin = (db: DB) => claims(db, { sub: target, session_id: sid });
const grant = (db: DB, enabled: boolean, generation: number) =>
  value(
    db,
    "public.shopthie_work_change($1,'Fixture_Target','fulfillment',$2,1,0,$3,'staff_assignment')",
    [target, enabled, generation],
  );
const denied = { code: "42501" };
async function actors(db: DB) {
  await db.exec("reset role");
  await bootstrap(db);
  await db.exec(
    `insert into auth.sessions(id,user_id,factor_id,aal,created_at) values ('${sid}','${target}','${targetFactor}','aal2',now()-interval '1 hour');set role authenticated`,
  );
  await change(db);
}
test("delegated Admin sees only tasks assigned by Owner in this grant generation", async (t) => {
  const db = await database(t);
  const { id } = await place(db);
  const other = await place(db, address);
  await value(db, "public.shopthie_order_cancel($1,$2)", [session, other.id]);
  await actors(db);
  const task = (await read(db)).tasks.find((item) => item.orderId === id)!.id;
  const queue = async (generation = 1) =>
    decodeFulfillment(
      await value(db, "public.shopthie_fulfillment_read($1,$2)", [sid, generation]),
    );
  const advance = () =>
    value(db, "public.shopthie_fulfillment_transition($1,1,$2,$3,'processing',$4)", [
      sid,
      id,
      task,
      key,
    ]);
  await admin(db);
  await assert.rejects(queue(), denied);
  await claims(db);
  await grant(db, true, 0);
  await admin(db);
  assert.equal((await queue())?.tasks.length, 0);
  assert.equal((await queue())?.report.salesMinor, 0);
  await assert.rejects(
    value(db, "public.shopthie_fulfillment_claim($1,1,$2,$3)", [sid, task, key]),
    denied,
  );
  assert.equal(await advance(), "unavailable");
  await claims(db);
  const assign = (revision: number, generation: number) =>
    value(db, "public.shopthie_fulfillment_claim($1,0,$2,$3,$4,$5,$6)", [
      session,
      task,
      key,
      revision,
      target,
      generation,
    ]);
  assert.deepEqual(await assign(1, 1), { id: task });
  await admin(db);
  assert.deepEqual(
    (await queue())?.tasks.map((item) => item.orderId),
    [id],
  );
  assert.equal((await queue())?.report.cancelledMinor, 0);
  const assigned = JSON.stringify(await queue());
  for (const privateField of [key, address, "is_default", "label", "idempotencyKey"])
    assert.ok(!assigned.includes(privateField), privateField);
  assert.deepEqual(await advance(), { id, status: "processing" });
  await claims(db);
  await grant(db, false, 1);
  await admin(db);
  await assert.rejects(queue(), denied);
  await assert.rejects(advance(), denied);
  await claims(db);
  await grant(db, true, 2);
  await admin(db);
  assert.equal((await queue(3))?.tasks.length, 0);
  await claims(db);
  assert.equal(await assign(3, 1), "unavailable");
  assert.deepEqual(await assign(3, 3), { id: task });
  assert.equal(await assign(1, 3), "conflict");
  assert.deepEqual(
    await value(db, "public.shopthie_fulfillment_claim($1,0,$2,$3,4)", [session, task, key]),
    { id: task },
  );
  const recovered = (await read(db)).tasks.find((item) => item.id === task)!;
  assert.equal(recovered.status, "processing");
  assert.equal(recovered.assignedTo, owner);
  await admin(db);
  assert.equal((await queue(3))?.tasks.length, 0);
  assert.equal(
    await value(db, "public.shopthie_fulfillment_transition($1,3,$2,$3,'packed',$4)", [
      sid,
      id,
      task,
      key,
    ]),
    "unavailable",
  );
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type='order.assign' and target_id=$1",
      [id],
    ),
    3,
  );
});

test("disabled order dependencies deny both roles and roll back changes at commit", async (t) => {
  const db = await database(t);
  const { id } = await place(db);
  await actors(db);
  await grant(db, true, 0);
  const task = (await read(db)).tasks[0].id;
  for (const name of ["orders", "inventory", "addresses"]) {
    await db.exec(
      `reset role; update shopthie_private.app_modules set enabled=false where id='${name}'; set role authenticated`,
    );
    for (const [actor, generation] of [
      [session, 0],
      [sid, 1],
    ] as const) {
      if (actor === sid) await admin(db);
      else await claims(db);
      await assert.rejects(
        value(db, "public.shopthie_fulfillment_read($1,$2)", [actor, generation]),
        denied,
      );
      await assert.rejects(
        value(db, "public.shopthie_fulfillment_transition($1,$2,$3,$4,'processing',$5)", [
          actor,
          generation,
          id,
          task,
          key,
        ]),
        denied,
      );
    }
    await db.exec(
      `reset role; update shopthie_private.app_modules set enabled=true where id='${name}'; set role authenticated`,
    );
  }
  await claims(db);
  await db.exec(`reset role; create function pg_temp.disable_orders() returns trigger language plpgsql as $$ begin update shopthie_private.app_modules set enabled=false where id='orders'; return new; end $$;
  create trigger disable_orders after update on shopthie_private.order_fulfillment_tasks for each row execute function pg_temp.disable_orders(); set role authenticated`);
  await assert.rejects(
    value(db, "public.shopthie_fulfillment_claim($1,0,$2,$3)", [session, task, key]),
    denied,
  );
  assert.equal((await read(db)).tasks[0].status, "open");
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type='order.assign'",
    ),
    0,
  );
});

test("valid saved AF address with optional postal code decodes alongside other orders", async (t) => {
  const db = await database(t);
  await place(db);
  const saved = await value<{ revision: number }>(db, "public.shopthie_address_save($1,$2,1)", [
    address,
    JSON.stringify({
      label: null,
      recipient: "Test Buyer",
      line1: "12 Test Lane",
      line2: "Unit 42",
      country_code: "AF",
      subdivision_code: null,
      subdivision_text: "Kabul",
      locality: "Kabul",
      postal_code: null,
      is_default: false,
    }),
  ]);
  const { id } = await value<{ id: string }>(
    db,
    "public.shopthie_order_place($1,$2,$3,$4,'pay_on_delivery',$5)",
    [session, address, address, saved.revision, JSON.stringify([line])],
  );
  await actors(db);
  const result = decodeFulfillment(await read(db));
  assert.equal(result?.tasks.length, 2);
  assert.equal(result.tasks.find((task) => task.orderId === id)?.delivery.postal_code, null);
});

test("anonymous and service roles cannot invoke fulfillment and authenticated users cannot bypass RPCs", async (t) => {
  const db = await database(t);
  await assert.rejects(read(db), denied);
  await db.exec("reset role");
  for (const role of ["anon", "service_role", "authenticated"]) {
    assert.equal(
      await value(
        db,
        `exists(select from pg_proc p join pg_namespace s on s.oid=p.pronamespace
      where s.nspname in ('public','shopthie_private') and p.proname ~ '(fulfillment_|order_return_refund|order_append|order_history_event|order_transaction_immutable)'
      and ($1<>'authenticated' or p.proname in ('fulfillment_lock','fulfillment_confirm','order_append','order_history_event','order_transaction_immutable'))
      and has_function_privilege($1::name,p.oid,'execute'))`,
        [role],
      ),
      false,
    );
    for (const table of ["order_transactions", "order_fulfillment_tasks"])
      assert.equal(
        await value(db, "has_table_privilege($1::name,$2,'select,insert,update,delete,truncate')", [
          role,
          `shopthie_private.${table}`,
        ]),
        false,
      );
  }
});

test("large queues keep complete totals and direct access to older orders", async (t) => {
  const db = await database(t);
  const { id } = await place(db);
  await db.exec(`reset role; insert into shopthie_private.customer_orders(customer_id,checkout_key,address_revision,delivery,lines,payment,total_minor)
    select customer_id,gen_random_uuid(),address_revision,delivery,lines,payment,total_minor from shopthie_private.customer_orders cross join generate_series(1,1000)`);
  await bootstrap(db);
  const queue = decodeFulfillment(await read(db));
  assert.equal(queue?.tasks.length, 25);
  assert.equal(queue.report.orderCount, 1001);
  assert.equal(queue.report.salesMinor, 1001 * 54900);
  for (const [page, order] of [
    [40, null],
    [0, id],
  ] as const) {
    const result = decodeFulfillment(
      await value(db, "public.shopthie_fulfillment_read($1,0,$2,$3)", [session, page, order]),
    );
    assert.deepEqual(
      result?.tasks.map((task) => task.orderId),
      [id],
    );
    assert.deepEqual(result?.report, queue.report);
  }
});

test("fulfillment rejects an unknown task and invalid transitions without residue", async (t) => {
  const db = await database(t);
  const receipt = await place(db);
  await db.exec("reset role");
  await bootstrap(db);
  await db.exec("reset role");
  assert.equal(
    await value(db, "public.shopthie_fulfillment_transition($1,$2,$3,$4,$5,$6)", [
      session,
      0,
      receipt.id,
      "00000000-0000-4000-8000-000000000999",
      "delivered",
      key,
    ]),
    "invalid",
  );
  assert.equal(
    await value(db, "public.shopthie_fulfillment_claim($1,$2,$3,$4)", [
      session,
      0,
      "00000000-0000-4000-8000-000000000999",
      key,
    ]),
    "unavailable",
  );
  assert.equal(await value(db, "count(*)::int from shopthie_private.order_transactions"), 1);
});

test("return recording aborts when inventory cannot append its one-time movement", async (t) => {
  const db = await database(t);
  const receipt = await place(db);
  await db.exec("reset role");
  await bootstrap(db);
  const task = (await read(db)).tasks[0].id;
  assert.deepEqual(
    await value(db, "public.shopthie_fulfillment_claim($1,$2,$3,$4)", [session, 0, task, key]),
    { id: task },
  );
  await value(db, "public.shopthie_fulfillment_transition($1,$2,$3,$4,$5,$6)", [
    session,
    0,
    receipt.id,
    task,
    "processing",
    key,
  ]);
  await value(db, "public.shopthie_fulfillment_transition($1,$2,$3,$4,$5,$6)", [
    session,
    0,
    receipt.id,
    task,
    "packed",
    key,
  ]);
  await value(db, "public.shopthie_fulfillment_transition($1,$2,$3,$4,$5,$6)", [
    session,
    0,
    receipt.id,
    task,
    "out_for_delivery",
    key,
  ]);
  await value(db, "public.shopthie_fulfillment_collect($1,$2,$3,$4,$5)", [
    session,
    0,
    receipt.id,
    task,
    key,
  ]);
  await db.exec(`reset role; create function pg_temp.suppress_return() returns trigger language plpgsql as $$ begin return null; end $$;
create trigger suppress_return before insert on shopthie_private.inventory_adjustments
for each row when(new.reason='order_returned') execute function pg_temp.suppress_return(); set role authenticated`);
  await assert.rejects(
    value(db, "public.shopthie_order_return_refund($1,$2,$3,$4,$5)", [
      session,
      0,
      receipt.id,
      task,
      "return-key",
    ]),
    /return_unconfirmed/,
  );
  await db.exec("reset role");
  assert.equal(
    await value(db, "status from shopthie_private.customer_orders where id=$1", [receipt.id]),
    "delivered",
  );
  assert.equal(
    await value(db, "count(*)::int from shopthie_private.order_transactions where order_id=$1", [
      receipt.id,
    ]),
    2,
  );
});

test("mandatory ledger, task, order and audit writes fail atomically", async (t) => {
  const db = await database(t);
  await db.exec(
    `reset role; create function pg_temp.suppress() returns trigger language plpgsql as $$ begin return null; end $$; set role authenticated`,
  );
  const state = () =>
    value(
      db,
      `jsonb_build_array(
    (select jsonb_agg(a order by id) from shopthie_private.customer_orders a),
    (select jsonb_agg(a order by id) from shopthie_private.order_fulfillment_tasks a),
    (select jsonb_agg(a order by id) from shopthie_private.order_transactions a),
    (select jsonb_agg(a order by revision) from shopthie_private.inventory_adjustments a),
    (select jsonb_agg(a order by id) from shopthie_private.audit_events a))`,
    );
  async function suppress(action: () => Promise<unknown>, table: string, when = "", op = "insert") {
    await db.exec(
      `reset role;create trigger fault before ${op} on shopthie_private.${table} for each row ${when} execute function pg_temp.suppress()`,
    );
    const before = await state();
    await db.exec("set role authenticated");
    await assert.rejects(action(), /unconfirmed|staff_management_denied/, `${table} ${when}`);
    await db.exec(`reset role; drop trigger fault on shopthie_private.${table}`);
    assert.deepEqual(await state(), before);
    await db.exec("set role authenticated");
  }
  const ledger = (action: () => Promise<unknown>, kind: string) =>
    suppress(action, "order_transactions", `when(new.kind='${kind}')`);
  await ledger(() => place(db), "sale");
  await suppress(() => place(db), "order_fulfillment_tasks");
  const { id } = await place(db);
  const cancel = () => value(db, "public.shopthie_order_cancel($1,$2)", [session, id]);
  await ledger(cancel, "cancellation");
  await suppress(cancel, "order_fulfillment_tasks", "", "update");
  await actors(db);
  const task = (await read(db)).tasks[0].id;
  const claim = () =>
    value(db, "public.shopthie_fulfillment_claim($1,0,$2,$3)", [session, task, key]);
  await suppress(claim, "order_fulfillment_tasks", "", "update");
  await claim();
  const advance = (next: string | null) =>
    value(db, "public.shopthie_fulfillment_transition($1,0,$2,$3,$4,$5)", [
      session,
      id,
      task,
      next,
      key,
    ]);
  assert.equal(await advance(null), "invalid");
  assert.equal(await advance("packed"), "conflict");
  for (const table of ["order_fulfillment_tasks", "customer_orders"])
    await suppress(() => advance("processing"), table, "", "update");
  for (const next of ["processing", "packed", "out_for_delivery"]) await advance(next);
  const collect = () =>
    value(db, "public.shopthie_fulfillment_collect($1,0,$2,$3,$4)", [session, id, task, key]);
  const refund = () =>
    value(db, "public.shopthie_order_return_refund($1,0,$2,$3,$4)", [session, id, task, key]);
  await ledger(collect, "collection");
  await suppress(collect, "audit_events");
  // Simulate inconsistent legacy status without modifying any immutable events.
  await db.exec(`begin; reset role; update shopthie_private.customer_orders set status='delivered';
    update shopthie_private.order_fulfillment_tasks set status='delivered'; set role authenticated`);
  assert.equal(await refund(), "conflict");
  assert.equal((await read(db)).report.refundedMinor, 0);
  await db.exec("rollback");
  await collect();
  await ledger(refund, "return");
  await ledger(refund, "refund");
  await suppress(refund, "audit_events", "when(new.event_type='order.refund')");
});

test("invalid collection keys cannot poison the immutable ledger", async (t) => {
  const db = await database(t);
  const { id } = await place(db);
  await actors(db);
  const task = (await read(db)).tasks[0].id;
  await value(db, "public.shopthie_fulfillment_claim($1,0,$2,$3)", [session, task, key]);
  for (const status of ["processing", "packed", "out_for_delivery"])
    await value(db, "public.shopthie_fulfillment_transition($1,0,$2,$3,$4,$5)", [
      session,
      id,
      task,
      status,
      key,
    ]);
  for (const invalid of [" ", null, "", "\t", "abc\n", "\u00a0", "a".repeat(121)])
    assert.equal(
      await value(db, "public.shopthie_fulfillment_collect($1,0,$2,$3,$4)", [
        session,
        id,
        task,
        invalid,
      ]),
      "invalid",
    );
  assert.equal(decodeFulfillment(await read(db))?.tasks[0].status, "out_for_delivery");
});

test("customer cancellation follows the fulfillment task lock order", async (t) => {
  const db = await database(t);
  const definition = await value<string>(
    db,
    "pg_get_functiondef('shopthie_private.order_cancel(uuid,uuid)'::regprocedure)",
  );
  assert.ok(
    definition.indexOf("order_fulfillment_tasks") < definition.indexOf("customer_orders where"),
  );
});
