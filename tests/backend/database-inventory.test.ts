import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { products } from "../../src/data/products.ts";
import {
  bootstrap,
  candidate,
  change,
  claims,
  directory,
  fixture,
  owner,
  session,
  target,
  targetFactor,
  type DB,
} from "./staff-management-fixture.ts";

const sid = "00000000-0000-4000-8000-000000000022";
const product = "google-pixel-8",
  variant = product + "-128gb";
const denied = { code: "42501" };
async function value<T = unknown>(db: DB, sql: string, args: unknown[] = []) {
  return (await db.query<{ v: T }>(`select (select ${sql}) v`, args)).rows[0].v;
}
async function database(t: test.TestContext) {
  const db = await fixture({ zero: true });
  t.after(() => db.close());
  for (const file of (await readdir(directory))
    .filter((n) => n > candidate && /^\d+_.+\.sql$/.test(n))
    .sort())
    await db.exec(await readFile(new URL(file, directory), "utf8"));
  await bootstrap(db);
  await db.exec(
    `insert into auth.sessions(id,user_id,factor_id,aal,created_at) values ('${sid}','${target}','${targetFactor}','aal2',now()-interval '1 hour');update shopthie_private.app_modules set enabled=true where id='product_catalog';set role authenticated`,
  );
  return db;
}
const enable = (db: DB) =>
  db.exec(
    "reset role;update shopthie_private.app_modules set enabled=true where id='inventory';set role authenticated",
  );
const snapshot = (db: DB) =>
  value<{ id: string; stock: Record<string, number> }[]>(
    db,
    "public.shopthie_inventory_snapshot()",
  );
test("installation is inert; opted-in storefront starts every published variant at zero and hides tombstones", async (t) => {
  const db = await database(t);
  assert.equal(
    await value(db, "exists(select from pg_proc where proname='shopthie_inventory_snapshot')"),
    true,
  );
  await db.exec("set role anon");
  assert.equal(await snapshot(db), null);
  await enable(db);
  const draft = "fixture-standard";
  assert.equal(
    await value(
      db,
      "public.shopthie_catalog_draft_save($1,null,'Sample','Details',1200,'Studio','speakers',4)",
      [draft],
    ),
    "saved",
  );
  assert.equal(await adjust(db, 0, 4, draft, "standard"), "invalid");
  assert.ok(!(await editor(db)).some((row) => row.product_id === draft));
  await db.exec("set role anon");
  const rows = await snapshot(db);
  assert.equal(rows.length, products.length);
  for (const p of products)
    assert.deepEqual(
      rows.find((x) => x.id === p.id)?.stock,
      Object.fromEntries(p.variants.map((v) => [v.id, 0])),
    );
  await db.exec("set role authenticated");
  assert.equal(await value(db, "public.shopthie_catalog_draft_publish($1,0)", [draft]), "saved");
  assert.deepEqual((await snapshot(db)).find((x) => x.id === draft)?.stock, { standard: 0 });
  assert.equal(await adjust(db, 0, 4, draft, "standard"), "saved");
  assert.equal(
    await value(db, "public.shopthie_catalog_set_visibility($1,1,true)", [draft]),
    "saved",
  );
  assert.deepEqual(
    (await snapshot(db)).find((x) => x.id === draft),
    { id: draft, hidden: true },
  );
  assert.equal(
    await value(db, "public.shopthie_catalog_set_visibility($1,2,false)", [draft]),
    "saved",
  );
  assert.deepEqual((await snapshot(db)).find((x) => x.id === draft)?.stock, { standard: 4 });
});

type Balance = {
  product_id: string;
  variant_id: string;
  quantity: number;
  revision: number;
  history: { revision: number; quantity: number; reason: string; recorded_at: string }[];
};
const editor = (db: DB, actor = session, generation = 0) =>
  value<Balance[]>(db, "public.shopthie_inventory_editor($1,$2)", [actor, generation]);
const adjust = (
  db: DB,
  revision = 0,
  quantity: number | null = 16,
  id = product,
  option = variant,
  reason = "received",
  actor = session,
  generation = 0,
) =>
  value(db, "public.shopthie_inventory_adjust($1,$2,$3,$4,$5,$6,$7)", [
    actor,
    generation,
    id,
    option,
    revision,
    quantity,
    reason,
  ]);
const act = (db: DB, extra: Record<string, unknown> = {}) =>
  claims(db, { sub: target, session_id: sid, ...extra });
const grant = (db: DB, scope: string, enabled = true, generation = 0, roleRevision = 1) =>
  value(db, "public.shopthie_work_change($1,'Fixture_Target',$2,$3,$4,0,$5,'staff_assignment')", [
    target,
    scope,
    enabled,
    roleRevision,
    generation,
  ]);

test("only current Owner or inventory Admin can read counts and append history; revoked forms never regain authority", async (t) => {
  const db = await database(t);
  assert.equal(
    await value(db, "exists(select from pg_proc where proname='shopthie_inventory_editor')"),
    true,
  );
  await assert.rejects(editor(db), denied);
  await assert.rejects(adjust(db), denied);
  await enable(db);
  const rejected = async (generation = 1) => {
    await assert.rejects(editor(db, sid, generation), denied);
    await assert.rejects(adjust(db, 0, 5, product, variant, "received", sid, generation), denied);
  };
  await grant(db, "employment", true, 0, 0);
  await act(db);
  await rejected();
  await rejected(0);
  await claims(db);
  await change(db);
  for (const scope of ["pricing", "publish", "copy", "scheduling"]) await grant(db, scope);
  await act(db);
  await rejected();
  await claims(db);
  await grant(db, "inventory");
  await rejected();
  await act(db, { aal: "aal1" });
  await rejected();
  await act(db, { amr: [] });
  await rejected();
  await act(db);
  await rejected(0);
  await assert.rejects(editor(db), denied);
  assert.equal((await editor(db, sid, 1)).find((x) => x.variant_id === variant)?.quantity, 0);
  assert.equal(await adjust(db, 0, 17, product, variant, "initial_count", sid, 1), "saved");
  await claims(db);
  await grant(db, "inventory", false, 1);
  await act(db);
  await rejected();
  await claims(db);
  await grant(db, "inventory", true, 2);
  await act(db);
  await rejected();
  assert.equal((await editor(db, sid, 3)).find((x) => x.variant_id === variant)?.quantity, 17);
  await db.exec(
    `reset role;update auth.mfa_factors set status='unverified' where id='${targetFactor}';set role authenticated`,
  );
  await rejected(3);
  await db.exec(
    `reset role;update auth.mfa_factors set status='verified' where id='${targetFactor}';update auth.users set banned_until=now()+interval '1 hour' where id='${target}';set role authenticated`,
  );
  await rejected(3);
  await claims(db);
  assert.equal(await adjust(db, 1, 999999, product, variant, "correction"), "saved");
  const row = (await editor(db)).find((x) => x.variant_id === variant)!;
  assert.equal(row.quantity, 999999);
  assert.deepEqual(
    row.history.map((h) => [h.revision, h.quantity, h.reason]),
    [
      [2, 999999, "correction"],
      [1, 17, "initial_count"],
    ],
  );
  await db.exec("set role anon");
  const visible = (await snapshot(db)).find((x) => x.id === product)!;
  assert.deepEqual(visible.stock, { [variant]: 5, [product + "-256gb"]: 0 });
  assert.deepEqual(Object.keys(visible).sort(), [
    "currency",
    "description",
    "id",
    "name",
    "omitted_specs",
    "price_minor",
    "stock",
  ]);
  await db.exec("reset role");
  assert.deepEqual(
    (
      await db.query(
        "select actor_id from shopthie_private.inventory_adjustments order by revision",
      )
    ).rows,
    [{ actor_id: target }, { actor_id: owner }],
  );
});
test("counts are whole, revisioned, bounded and atomic with an immutable private audit", async (t) => {
  const db = await database(t);
  await enable(db);
  for (const count of [null, -1, 1.01, 1000000, NaN])
    assert.equal(await adjust(db, 0, count), "invalid");
  for (const bad of ["standard", "apple-iphone-15-128gb", "none"])
    assert.equal(await adjust(db, 0, 4, product, bad), "invalid");
  assert.equal(await adjust(db, -1), "invalid");
  assert.equal(await adjust(db, 0, 4, product, variant, "other"), "invalid");
  assert.equal(await adjust(db, 0, 0), "unchanged");
  assert.equal(await adjust(db), "saved");
  assert.equal(await adjust(db, 0, 2), "stale");
  assert.equal(await adjust(db, 1), "unchanged");
  for (const body of [
    "return null;",
    "new.reason:='correction';return new;",
    `update auth.sessions set aal='aal1' where id='${session}';return new;`,
  ]) {
    await db.exec(`reset role;create or replace function public.interfere() returns trigger language plpgsql as $$begin ${body} end$$;
 create or replace trigger intercept before insert on shopthie_private.inventory_adjustments for each row execute function public.interfere();set role authenticated`);
    await assert.rejects(adjust(db, 1, 0));
    const row = (await editor(db)).find((b) => b.variant_id === variant)!;
    assert.equal(row.revision, 1);
    assert.equal(row.quantity, 16);
  }
  await db.exec(
    "reset role;drop trigger intercept on shopthie_private.inventory_adjustments;set role authenticated",
  );
  for (let revision = 1; revision <= 6; revision++)
    assert.equal(await adjust(db, revision, revision), "saved");
  const latest = (await editor(db)).find((x) => x.variant_id === variant)!;
  assert.deepEqual(
    latest.history.map((h) => h.revision),
    [7, 6, 5, 4, 3],
  );
  await db.exec("reset role");
  assert.equal(await value(db, "count(*)::int from shopthie_private.inventory_adjustments"), 7);
});
test("application ACLs: no direct table or helper access, unauthenticated requests cannot see or change exact stock", async (t) => {
  const db = await database(t);
  await enable(db);
  await db.exec("reset role");
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(
      await value(
        db,
        `bool_or(has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='shopthie_private' and c.relname in ('inventory_adjustments','inventory_balances')`,
        [role],
      ),
      false,
    );
    const fns = await db.query<{ proname: string; allowed: boolean }>(
      `select proname,has_function_privilege($1,p.oid,'EXECUTE') allowed from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','shopthie_private') and proname ~ '^(shopthie_)?inventory_'`,
      [role],
    );
    assert.equal(fns.rows.length, 7);
    for (const f of fns.rows)
      assert.equal(
        f.allowed,
        f.proname.endsWith("snapshot")
          ? role !== "service_role"
          : role === "authenticated" && /_(adjust|editor)$/.test(f.proname),
        f.proname,
      );
  }
  await db.exec("set role anon");
  await assert.rejects(editor(db), denied);
  await assert.rejects(adjust(db), denied);
  await db.exec("set role authenticated");
  await claims(db, { aal: "aal1" });
  await assert.rejects(editor(db), denied);
  await assert.rejects(adjust(db), denied);
});
