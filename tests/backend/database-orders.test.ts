import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import {
  candidate,
  claims,
  directory,
  fixture,
  owner,
  session,
  target,
  targetFactor,
  type DB,
} from "./staff-management-fixture.ts";

const key = "00000000-0000-4000-8000-000000000100";
const address = "00000000-0000-4000-8000-000000000101";
const line = {
  productId: "google-pixel-8",
  variantId: "google-pixel-8-128gb",
  name: "Pixel 8",
  option: "128 GB",
  quantity: 2,
  unitMinor: 54900,
};
const second = { ...line, variantId: "google-pixel-8-256gb", option: "256 GB", quantity: 1 };
async function value<T = unknown>(db: DB, sql: string, args: unknown[] = []) {
  return (await db.query<{ v: T }>(`select (select ${sql}) v`, args)).rows[0].v;
}
async function database(t: test.TestContext) {
  const db = await fixture({ zero: true });
  t.after(() => db.close());
  for (const file of (await readdir(directory)).filter((n) => n > candidate).sort())
    await db.exec(await readFile(new URL(file, directory), "utf8"));
  await db.exec(`update shopthie_private.app_modules set enabled=true where id in ('product_catalog','inventory','orders');
 insert into shopthie_private.address_books values ('${owner}',1);
 insert into shopthie_private.addresses(id,user_id,recipient,line1,country_code,subdivision_code,locality,postal_code) values ('${address}','${owner}','Test Buyer','12 Test Lane','US',(select code from shopthie_private.address_subdivisions where country_code='US' order by code limit 1),'Test City','90001');
 insert into shopthie_private.inventory_adjustments(product_id,variant_id,revision,quantity,reason,actor_id,recorded_at)
 select product_id,variant_id,1,2,'initial_count','${target}',now() from shopthie_private.inventory_balances where product_id='google-pixel-8'; set role authenticated`);
  return db;
}
const cancel = (db: DB, id: string, proof = session) =>
  value(db, "public.shopthie_order_cancel($1,$2)", [proof, id]);
const read = (db: DB) =>
  value<{
    session: string;
    orders: {
      id: string;
      status: string;
      totalMinor: number;
      delivery: { line1: string };
      lines: unknown[];
    }[];
  }>(db, "public.shopthie_orders_read()");
const place = (
  db: DB,
  lines: unknown = [line, second],
  id = key,
  ship = address,
  revision = 1,
  method = "pay_on_delivery",
  proof = session,
) =>
  value<{ id: string } | string>(db, "public.shopthie_order_place($1,$2,$3,$4,$5,$6)", [
    proof,
    id,
    ship,
    revision,
    method,
    JSON.stringify(lines),
  ]);
test("committed pay-on-delivery receipt snapshots exact terms once, even after address and catalog edits", async (t) => {
  const db = await database(t);
  assert.equal(
    await value(db, "to_regprocedure('public.shopthie_orders_read()') is not null"),
    true,
    "orders read RPC installed",
  );
  assert.deepEqual((await read(db)).orders, []);
  const receipt = await place(db);
  assert.ok(typeof receipt === "object" && receipt.id);
  await db.exec(
    `reset role; delete from shopthie_private.addresses; update shopthie_private.address_books set revision=2; update shopthie_private.catalog_products set price_minor=19; set role authenticated`,
  );
  assert.deepEqual(await place(db), receipt);
  assert.equal(await place(db, [line]), "conflict");
  const history = await read(db);
  assert.equal(history.session, session);
  assert.equal(history.orders.length, 1);
  const order = history.orders[0];
  assert.equal(order.id, receipt.id);
  assert.equal(order.status, "placed");
  assert.equal(order.totalMinor, 164700);
  assert.deepEqual(order.lines, [line, second]);
  assert.equal(order.delivery.line1, "12 Test Lane");
  await db.exec("reset role");
  assert.deepEqual(
    await value(
      db,
      "array_agg(quantity order by variant_id) from shopthie_private.inventory_adjustments where reason='order_placed'",
    ),
    [0, 1],
  );
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type='order.place' and actor_id=$1 and target_id=$2",
      [owner, receipt.id],
    ),
    1,
  );
});

test("only the buyer may cancel; cancellation after hiding restores each option just once", async (t) => {
  const db = await database(t);
  const receipt = await place(db);
  assert.ok(typeof receipt === "object");
  await db.exec(`reset role; insert into shopthie_private.catalog_hidden_products values ('google-pixel-8');
 insert into auth.sessions(id,user_id,factor_id,aal,created_at) values ('${targetFactor}','${target}','${targetFactor}','aal2',now()); set role authenticated`);
  await claims(db, { sub: target, session_id: targetFactor });
  assert.deepEqual((await read(db)).orders, []);
  assert.equal(await cancel(db, receipt.id, targetFactor), "unavailable");
  assert.equal(
    await place(db, [line], key, address, 1, "pay_on_delivery", targetFactor),
    "address_changed",
  );
  await claims(db);
  assert.equal(await place(db, [second], target), "unavailable");
  assert.deepEqual(await cancel(db, receipt.id), receipt);
  assert.deepEqual(await cancel(db, receipt.id), receipt);
  assert.deepEqual(await place(db), receipt);
  assert.equal((await read(db)).orders[0].status, "cancelled");
  await db.exec("reset role");
  assert.deepEqual(
    await value(
      db,
      "array_agg(quantity order by variant_id) from shopthie_private.inventory_adjustments where reason='order_cancelled'",
    ),
    [2, 2],
  );
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type='order.cancel'",
    ),
    1,
  );
});

test("missing live authority and direct access fail closed", async (t) => {
  const db = await database(t);
  const denied = { code: "42501" };
  await assert.rejects(place(db, undefined, key, address, 1, "pay_on_delivery", target), denied);
  for (const patch of [{ aal: "aal1" }, { is_anonymous: true }, { session_id: key }, { exp: 10 }]) {
    await claims(db, patch);
    await assert.rejects(read(db), denied);
    await assert.rejects(place(db), denied);
  }
  await claims(db);
  for (const id of ["inventory", "product_catalog", "orders", "addresses", "geography"]) {
    await db.exec(
      `reset role;update shopthie_private.app_modules set enabled=false where id='${id}';set role authenticated`,
    );
    await assert.rejects(place(db), denied);
    await assert.rejects(read(db), denied);
    await db.exec(
      `reset role;update shopthie_private.app_modules set enabled=true where id='${id}';set role authenticated`,
    );
  }
  for (const role of ["authenticated", "anon", "service_role"]) {
    await db.exec(`reset role; set role ${role}`);
    await assert.rejects(db.query("select * from shopthie_private.customer_orders"), denied);
    await assert.rejects(db.query("select shopthie_private.order_session()"), denied);
    if (role !== "authenticated") {
      await assert.rejects(read(db), denied);
      await assert.rejects(place(db), denied);
      await assert.rejects(cancel(db, key), denied);
    }
  }
  await db.exec(
    `reset role;update shopthie_private.app_accounts set status='suspended';set role authenticated`,
  );
  await assert.rejects(place(db), denied);
  await db.exec(
    `reset role;update shopthie_private.app_accounts set status='active';delete from auth.sessions;set role authenticated`,
  );
  await assert.rejects(read(db), denied);
});

test("invalid last line, price, payment or address cannot partially commit (seed 901)", async (t) => {
  const db = await database(t);
  for (const bad of [
    null,
    [],
    {},
    [line, line],
    [line, null],
    Array(101).fill(line),
    [line, { ...second, quantity: 1.5 }],
    [line, { ...second, quantity: "1" }],
    [line, { ...second, quantity: 3 }],
    [line, { ...second, variantId: "standard" }],
    [line, { ...second, customer_id: target }],
  ])
    assert.equal(typeof (await place(db, bad)), "string");
  assert.equal(await place(db, undefined, key, address, 1, "card"), "invalid");
  assert.equal(await place(db, undefined, key, address, 2), "address_changed");
  let seed = 901;
  for (let i = 0; i < 45; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    assert.equal(
      await place(db, [line, { ...second, unitMinor: second.unitMinor + 1 + (seed % 10000) }]),
      "changed",
    );
  }
  assert.deepEqual((await read(db)).orders, []);
  await db.exec(`reset role; create function pg_temp.suppress() returns trigger language plpgsql as $$ begin return null; end $$;
 create trigger suppress before insert on shopthie_private.inventory_adjustments for each row when(new.variant_id like '%-256gb') execute function pg_temp.suppress();set role authenticated`);
  await assert.rejects(place(db), /order_unconfirmed/);
  await db.exec(
    `reset role;drop trigger suppress on shopthie_private.inventory_adjustments; create trigger suppress before insert on shopthie_private.audit_events for each row execute function pg_temp.suppress();set role authenticated`,
  );
  await assert.rejects(place(db), { code: "42501" });
  assert.deepEqual((await read(db)).orders, []);
  await db.exec("reset role");
  assert.equal(await value(db, "count(*)::int from shopthie_private.inventory_adjustments"), 2);
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type like 'order.%'",
    ),
    0,
  );
});
