import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { decodeProcurement, type Receipt } from "../../src/modules/procurement/policy.ts";
import {
  fixture,
  bootstrap,
  directory,
  session,
  target,
  targetFactor,
  change,
  claims,
  type DB,
} from "./staff-management-fixture.ts";

const candidate = "20261109165944_staff_management.sql";
const denied = { code: "42501" };
const product = "google-pixel-8";
const variant = `${product}-128gb`;

async function value<T = unknown>(db: DB, sql: string, args: unknown[] = []) {
  return (await db.query<{ v: T }>(`select (select ${sql}) v`, args)).rows[0].v;
}
async function database(t: test.TestContext) {
  const db = await fixture({ zero: true });
  t.after(() => db.close());
  for (const file of (await readdir(directory)).filter((n) => n > candidate).sort())
    await db.exec(await readFile(new URL(file, directory), "utf8"));
  await bootstrap(db);
  await db.exec(
    "reset role; update shopthie_private.app_modules set enabled=true where id in ('product_catalog','inventory','procurement'); set role authenticated",
  );
  return db;
}
const editor = (db: DB, generation = 0) =>
  value<{ suppliers: unknown[]; sourcing: unknown[]; orders: unknown[] }>(
    db,
    "public.shopthie_procurement_editor($1,$2)",
    [session, generation],
  );
const saveSupplier = (
  db: DB,
  id: string | null = null,
  revision = 0,
  name = "Northwind Audio",
  contact = "buyer@northwind.example",
  address = "1 Test Street",
  archived = false,
) =>
  value<{ id: string; revision: number } | string>(
    db,
    "public.shopthie_supplier_save($1,$2,$3,$4,$5,$6,$7,$8)",
    [session, 0, id, revision, name, contact, address, archived],
  );
const saveSource = (db: DB, supplier: string, revision = 0, cost = 12500) =>
  value(db, "public.shopthie_source_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [
    session,
    0,
    product,
    variant,
    supplier,
    revision,
    "NW-PIXEL-128",
    cost,
    4,
    1,
  ]);
const createOrder = (db: DB, supplier: string, lines: unknown, reference = "PO-TEST-001") =>
  value<{ id: string; revision: number; status: string }>(
    db,
    "public.shopthie_purchase_order_create($1,$2,$3,$4,$5)",
    [session, 0, supplier, reference, JSON.stringify(lines)],
  );
const receive = (db: DB, po: string, key: string, lines: unknown) =>
  value(db, "public.shopthie_purchase_order_receive($1,$2,$3,$4,$5)", [
    session,
    0,
    po,
    key,
    JSON.stringify(lines),
  ]);

test("supplier, sourcing, purchase-order cost snapshots and one-time partial receipt are private and audited", async (t) => {
  const db = await database(t);
  await db.exec(
    "reset role; update shopthie_private.app_modules set enabled=false where id='procurement'; set role authenticated",
  );
  await assert.rejects(editor(db), denied);
  await db.exec(
    "reset role; update shopthie_private.app_modules set enabled=true where id='procurement'; set role authenticated",
  );
  const supplier = (await saveSupplier(db)) as { id: string; revision: number };
  assert.match(supplier.id, /^[0-9a-f-]{36}$/);
  assert.equal(await saveSource(db, supplier.id), "saved");
  const po = await createOrder(db, supplier.id, [
    { product_id: product, variant_id: variant, source_revision: 1, quantity: 3 },
  ]);
  assert.equal(po.status, "open");
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "unit_cost_minor from shopthie_private.purchase_order_lines where purchase_order_id=$1",
      [po.id],
    ),
    12500,
  );
  await db.exec("set role authenticated");
  assert.equal(await saveSource(db, supplier.id, 0, 99999), "stale");
  assert.equal(await saveSource(db, supplier.id, 1, 99999), "saved");
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "unit_cost_minor from shopthie_private.purchase_order_lines where purchase_order_id=$1",
      [po.id],
    ),
    12500,
  );
  await db.exec("set role authenticated");
  await db.exec("reset role");
  const line = await value<string>(
    db,
    "id::text from shopthie_private.purchase_order_lines where purchase_order_id=$1",
    [po.id],
  );
  await db.exec("set role authenticated");
  assert.equal(await receive(db, po.id, "receipt-1", [{ line_id: line, quantity: 2 }]), "saved");
  await db.exec("reset role");
  assert.equal(
    await value(db, "quantity_received from shopthie_private.purchase_order_lines where id=$1", [
      line,
    ]),
    2,
  );
  assert.equal(
    await value(
      db,
      "quantity from shopthie_private.inventory_adjustments where product_id=$1 and variant_id=$2",
      [product, variant],
    ),
    2,
  );
  await db.exec("set role authenticated");
  assert.equal(
    await receive(db, po.id, "receipt-1", [{ line_id: line, quantity: 2 }]),
    "duplicate",
  );
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.purchase_order_receipts where purchase_order_id=$1",
      [po.id],
    ),
    1,
  );
  await db.exec("set role authenticated");
  assert.equal(await receive(db, po.id, "receipt-2", [{ line_id: line, quantity: 1 }]), "saved");
  assert.equal(
    await receive(db, po.id, "receipt-2", [{ line_id: line, quantity: 1 }]),
    "duplicate",
  );
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.purchase_order_receipts where purchase_order_id=$1",
      [po.id],
    ),
    2,
  );
  await db.exec("set role authenticated");
  const history = await value<Receipt[]>(db, "public.shopthie_purchase_receipt_history($1,$2,$3)", [
    session,
    0,
    po.id,
  ]);
  assert.equal(history.length, 2);
  assert.deepEqual(
    history.map((r) => [r.receipt_key, r.lines]),
    [
      ["receipt-1", [{ line_id: line, quantity: 2 }]],
      ["receipt-2", [{ line_id: line, quantity: 1 }]],
    ],
  );
  const rows = await editor(db);
  assert.deepEqual(decodeProcurement(rows)?.orders[0].receipts, history);
  const order = rows.orders[0] as Record<string, unknown>;
  for (const corrupt of [
    { received_at: "invalid" },
    { actor_id: target },
    { lines: [{ line_id: target, quantity: 2 }] },
    { lines: [{ line_id: line, quantity: 1 }] },
  ]) {
    assert.equal(
      decodeProcurement({
        ...rows,
        orders: [{ ...order, receipts: [{ ...history[0], ...corrupt }, history[1]] }],
      }),
      null,
    );
  }
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type like 'procurement.%'",
    ),
    6,
  );
  const sid = "00000000-0000-4000-8000-000000000022";
  await db.exec(
    `insert into auth.sessions(id,user_id,factor_id,aal,created_at) values ('${sid}','${target}','${targetFactor}','aal2',now()-interval '1 hour');set role authenticated`,
  );
  await change(db);
  const grant = (enabled: boolean, generation: number) =>
    value(
      db,
      "public.shopthie_work_change($1,'Fixture_Target','procurement',$2,1,0,$3,'staff_assignment')",
      [target, enabled, generation],
    );
  const trace = () => value(db, "public.shopthie_purchase_receipt_history($1,1,$2)", [sid, po.id]);
  const admin = () => value(db, "public.shopthie_procurement_editor($1,1)", [sid]);
  await claims(db, { sub: target, session_id: sid });
  await assert.rejects(trace(), denied);
  await assert.rejects(admin(), denied);
  await claims(db);
  await grant(true, 0);
  await claims(db, { sub: target, session_id: sid, aal: "aal1" });
  await assert.rejects(trace(), denied);
  await claims(db, { sub: target, session_id: sid });
  assert.deepEqual(await trace(), history);
  assert.deepEqual(decodeProcurement(await admin())?.orders[0].receipts, history);
  await claims(db);
  await grant(false, 1);
  await claims(db, { sub: target, session_id: sid });
  await assert.rejects(trace(), denied);
  await assert.rejects(admin(), denied);
});

test("supplier revisions reject stale edits without changing saved details or audit", async (t) => {
  const db = await database(t);
  const supplier = (await saveSupplier(db)) as { id: string };
  assert.deepEqual(await saveSupplier(db, supplier.id, 0, "East", "Test buyer", "East road"), {
    id: supplier.id,
    revision: 1,
    archived: false,
  });
  assert.equal(await saveSupplier(db, supplier.id, 0, "Stale"), null);
  const { id, revision, name, contact, address } = (await editor(db)).suppliers[0] as Record<
    string,
    unknown
  >;
  assert.deepEqual(
    { id, revision, name, contact, address },
    { id: supplier.id, revision: 1, name: "East", contact: "Test buyer", address: "East road" },
  );
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type='procurement.supplier.update'",
    ),
    1,
  );
});

test("stale or missing terms on any line leave no PO, lines or audit; fresh terms snapshot server costs", async (t) => {
  const db = await database(t);
  const { id } = (await saveSupplier(db)) as { id: string };
  assert.equal(await saveSource(db, id), "saved");
  const sibling = `${product}-256gb`;
  assert.equal(
    await value(db, "public.shopthie_source_save($1,0,$2,$3,$4,0,'SIBLING',500,0,1)", [
      session,
      product,
      sibling,
      id,
    ]),
    "saved",
  );
  const first = { product_id: product, variant_id: sibling, quantity: 3, source_revision: 1 };
  const second = { product_id: product, variant_id: variant, quantity: 4 };
  assert.equal(await saveSource(db, id, 1, 111111), "saved");
  assert.equal(await createOrder(db, id, [second]), null);
  for (const source_revision of [0, null, "2", -1, 1.5, 2147483648]) {
    assert.equal(await createOrder(db, id, [first, { ...second, source_revision }]), null);
  }
  const current = { ...second, source_revision: 2 };
  assert.equal(await createOrder(db, id, [first, { ...current, unit_cost_minor: 1 }]), null);
  assert.equal(await createOrder(db, id, [first, { ...second, source_revision: 1 }]), "stale");
  await db.exec("reset role");
  for (const table of [
    "purchase_orders",
    "purchase_order_lines",
    "audit_events where event_type='procurement.purchase_order.create'",
  ]) {
    assert.equal(await value(db, `count(*)::int from shopthie_private.${table}`), 0);
  }
  await db.exec("set role authenticated");
  assert.equal((await createOrder(db, id, [first, current])).status, "open");
  const lines = decodeProcurement(await editor(db))!.orders[0].lines;
  assert.deepEqual(
    lines.map((l) => [l.variant_id, l.supplier_sku, l.unit_cost_minor]),
    [
      [variant, "NW-PIXEL-128", 111111],
      [sibling, "SIBLING", 500],
    ],
  );
});

test("invalid multi-line receipts roll back all writes and archived suppliers remain readable but cannot start new orders", async (t) => {
  const db = await database(t);
  const supplier = (await saveSupplier(db, null, 0, "Archive Me")) as {
    id: string;
    revision: number;
  };
  assert.equal(await saveSource(db, supplier.id), "saved");
  const po = await createOrder(db, supplier.id, [
    { product_id: product, variant_id: variant, source_revision: 1, quantity: 4 },
  ]);
  await db.exec("reset role");
  const line = await value<string>(
    db,
    "id::text from shopthie_private.purchase_order_lines where purchase_order_id=$1",
    [po.id],
  );
  await db.exec("set role authenticated");
  assert.equal(
    await receive(db, po.id, "bad", [
      { line_id: line, quantity: 2 },
      { line_id: "00000000-0000-4000-8000-000000000099", quantity: 1 },
    ]),
    "invalid",
  );
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.purchase_order_receipts where purchase_order_id=$1",
      [po.id],
    ),
    0,
  );
  await db.exec("reset role");
  assert.equal(
    await value(db, "quantity_received from shopthie_private.purchase_order_lines where id=$1", [
      line,
    ]),
    0,
  );
  assert.equal(
    await value(
      db,
      "coalesce((select quantity from shopthie_private.inventory_adjustments where product_id=$1 and variant_id=$2),0)",
      [product, variant],
    ),
    0,
  );
  await db.exec("set role authenticated");
  const archived = await saveSupplier(
    db,
    supplier.id,
    supplier.revision,
    "Archive Me",
    "contact",
    "address",
    true,
  );
  assert.deepEqual(archived, { id: supplier.id, revision: 1, archived: true });
  await db.exec("reset role");
  assert.equal(
    await value(db, "status from shopthie_private.purchase_orders where id=$1", [po.id]),
    "open",
  );
  await db.exec("set role authenticated");
  const rows = await editor(db);
  assert.equal(rows.suppliers.length, 1);
  assert.equal((rows.suppliers[0] as { archived: boolean }).archived, true);
  assert.equal(
    await createOrder(
      db,
      supplier.id,
      [{ product_id: product, variant_id: variant, source_revision: 1, quantity: 1 }],
      "NEW-REF",
    ),
    null,
  );
});

test("direct RPCs reject malformed fields and below-minimum orders without poisoning the editor", async (t) => {
  const db = await database(t);
  const supplier = (await saveSupplier(db)) as { id: string };
  assert.equal(await saveSupplier(db, supplier.id, 0, "New", "bad\ncontact"), null);
  assert.equal(
    await value(db, "public.shopthie_source_save($1,0,$2,$3,$4,0,'SKU',200,2,3)", [
      session,
      product,
      variant,
      supplier.id,
    ]),
    "saved",
  );
  const item = { product_id: product, variant_id: variant, source_revision: 1 };
  for (const quantity of [null, "3", 0, 1, 2, 3.2, 1000000]) {
    assert.equal(await createOrder(db, supplier.id, [{ ...item, quantity }]), null);
  }
  const po = await createOrder(db, supplier.id, [{ ...item, quantity: 3 }]);
  const before = decodeProcurement(await editor(db))!;
  const line_id = before.orders[0].lines[0].id;
  for (const quantity of [null, "1", 0, -1, 4, 1.2, 1000000]) {
    assert.equal(await receive(db, po.id, "bad", [{ line_id, quantity }]), "invalid");
  }
  assert.equal(await receive(db, po.id, "bad\nkey", [{ line_id, quantity: 1 }]), "invalid");
  assert.deepEqual(decodeProcurement(await editor(db)), before);
});

test("a suppressed ledger insert rolls back the receipt, order counts and audit", async (t) => {
  const db = await database(t);
  const supplier = (await saveSupplier(db)) as { id: string };
  assert.equal(await saveSource(db, supplier.id), "saved");
  const po = await createOrder(db, supplier.id, [
    { product_id: product, variant_id: variant, source_revision: 1, quantity: 3 },
  ]);
  const before = await editor(db);
  const line_id = decodeProcurement(before)!.orders[0].lines[0].id;
  await db.exec(`reset role; create function public.suppress() returns trigger language plpgsql as $$begin return null; end;$$;
    create trigger suppress before insert on shopthie_private.inventory_adjustments for each row execute function public.suppress(); set role authenticated`);
  await assert.rejects(
    receive(db, po.id, "delivery", [{ line_id, quantity: 1 }]),
    /receipt_unconfirmed/,
  );
  assert.deepEqual(await editor(db), before);
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type='procurement.receipt.receive'",
    ),
    0,
  );
});

test("anonymous, customer and ungranted staff cannot access supplier costs or contacts; raw tables are denied", async (t) => {
  const db = await database(t);
  await claims(db, { is_anonymous: true });
  await assert.rejects(editor(db), denied);
  await assert.rejects(saveSupplier(db), denied);
  await claims(db);
  await db.exec("reset role; set role anon");
  await assert.rejects(editor(db), denied);
  await db.exec("reset role");
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(
      await value(
        db,
        `bool_or(has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) from pg_class c join pg_namespace n on c.relnamespace=n.oid where n.nspname='shopthie_private' and c.relkind='r' and (c.relname like 'procurement_%' or c.relname like 'purchase_order%')`,
        [role],
      ),
      false,
    );
    assert.equal(
      await value(
        db,
        "has_function_privilege($1,'shopthie_private.receipt_projection(uuid)','EXECUTE')",
        [role],
      ),
      false,
    );
    assert.equal(
      await value(
        db,
        `bool_and(has_function_privilege($1,p.oid,'EXECUTE')=($1='authenticated')) from pg_proc p join pg_namespace n on p.pronamespace=n.oid where n.nspname='public' and p.proname in ('shopthie_supplier_save','shopthie_source_save','shopthie_procurement_editor','shopthie_purchase_order_create','shopthie_purchase_order_receive','shopthie_purchase_receipt_history')`,
        [role],
      ),
      true,
    );
  }
  await db.exec("set role authenticated");
  await claims(db, { sub: target, session_id: "00000000-0000-4000-8000-000000000021" });
  await assert.rejects(editor(db), denied);
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      "count(*)::int from shopthie_private.audit_events where event_type like 'procurement.%'",
    ),
    0,
  );
});
