import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import {
  bootstrap,
  candidate,
  change,
  claims,
  directory,
  fixture,
  owner,
  ready,
  target,
  targetFactor,
  type DB,
} from "./staff-management-fixture.ts";

const sid = "00000000-0000-4000-8000-000000000022";
const denied = { code: "42501" };
const conflict = { code: "P0001" };
async function database(t: test.TestContext) {
  const db = await fixture({ zero: true });
  t.after(() => db.close());
  for (const file of (await readdir(directory))
    .filter((n) => n > candidate && /^\d+_.+\.sql$/.test(n))
    .sort())
    await db.exec(await readFile(new URL(file, directory), "utf8"));
  await bootstrap(db);
  await db.exec(`update shopthie_private.app_modules set enabled=true where id in ('account_wishlist','product_catalog');
    insert into auth.sessions(id,user_id,factor_id,aal,created_at) values ('${sid}','${target}','${targetFactor}','aal2',now()-interval '1 hour'); set role authenticated`);
  assert.equal(await ready(db), true);
  return db;
}
async function value(db: DB, sql: string, args: unknown[] = []) {
  return (await db.query<{ r: unknown }>(`select ${sql} r`, args)).rows[0].r;
}
function asTarget(db: DB, patch: Record<string, unknown> = {}) {
  return claims(db, { sub: target, session_id: sid, ...patch });
}
const access = (db: DB) => value(db, "public.shopthie_work_access()");
const product = "google-pixel-8";
const rows = (db: DB, scope: string, generation = 1) =>
  value(db, "public.shopthie_work_catalog($1,$2,$3)", [sid, scope, generation]);
const price = (db: DB, amount: number | null = 12345, rev = 0, gen = 1) =>
  value(db, "public.shopthie_work_price($1,$2,$3,$4,$5)", [sid, gen, product, rev, amount]);
const copy = (db: DB, rev = 0) =>
  value(db, `public.shopthie_work_copy($1,1,$2,$3,'New name','Updated copy')`, [sid, product, rev]);
const publish = (db: DB, rev = 0) =>
  value(db, `public.shopthie_work_publish($1,1,'work-draft',$2)`, [sid, rev]);

test("each Admin grant authorizes only its own operation; revoke and reissue retire stale forms", async (t) => {
  const db = await database(t);
  await change(db);
  await assert.rejects(assign(db, "employment", true, 0, 1), conflict);
  await asTarget(db);
  assert.equal(await access(db), null);
  for (const scope of ["copy", "pricing", "inventory"]) {
    await claims(db);
    assert.equal(await assign(db, scope), 1);
    await asTarget(db);
    assert.deepEqual(await access(db), {
      subject: target,
      session: sid,
      factor: targetFactor,
      role: "admin",
      grants: { [scope]: 1 },
    });
    await assert.rejects(value(db, "public.shopthie_catalog_editor_v3()"), denied);
    await assert.rejects(
      value(db, "public.shopthie_catalog_draft_publish('work-draft',0)"),
      denied,
    );
    await assert.rejects(rows(db, "publish"), denied);
    await assert.rejects(change(db), denied);
    await assert.rejects(lookup(db), denied);
    await assert.rejects(assign(db, "inventory"), denied);
    if (scope === "copy") {
      assert.equal(await copy(db), "saved");
      const data = (await rows(db, scope)) as { id: string }[];
      assert.deepEqual(
        data.find((p) => p.id === product),
        { id: product, revision: 1, name: "New name", description: "Updated copy" },
      );
    } else {
      await assert.rejects(copy(db), denied);
      await assert.rejects(rows(db, "copy"), denied);
    }
    if (scope === "pricing") {
      assert.equal(await price(db), "stale");
      for (const invalid of [null, -1, 12.5, 10000000])
        assert.equal(await price(db, invalid, 1), "invalid");
      assert.equal(await price(db, 54900, 1), "unchanged");
      assert.equal(await price(db, 12345, 1), "saved");
      const data = (await rows(db, scope)) as { id: string }[];
      assert.deepEqual(
        data.find((p) => p.id === product),
        { id: product, revision: 2, name: "New name", price_minor: 12345 },
      );
    } else {
      await assert.rejects(price(db), denied);
      await assert.rejects(rows(db, "pricing"), denied);
    }
    if (scope === "inventory") {
      await assert.rejects(rows(db, "inventory"), denied);
      await db.exec("reset role");
      await value(db, "shopthie_private.work_lock($1,'inventory',1)", [sid]);
      await db.exec("set role authenticated");
    }
    await claims(db);
    assert.equal(await assign(db, scope, false, 1), 2);
    await assert.rejects(assign(db, scope, true, 0), conflict);
    await asTarget(db);
    assert.equal(await access(db), null);
    await assert.rejects(copy(db, 2), denied);
    await assert.rejects(price(db, 1, 2), denied);
    await db.exec("reset role");
    await assert.rejects(value(db, "shopthie_private.work_lock($1,'inventory',1)", [sid]), denied);
    await db.exec("set role authenticated");
  }
  await claims(db);
  await assign(db, "pricing", true, 2);
  await asTarget(db);
  await assert.rejects(price(db, 1, 2), denied);
  await db.exec("reset role");
  assert.deepEqual(
    (
      await db.query(
        "select actor_id,changed_fields from shopthie_private.catalog_audit order by revision",
      )
    ).rows,
    [["name", "description"], ["price_minor"]].map((changed_fields) => ({
      actor_id: target,
      changed_fields,
    })),
  );
});
test("publish is saved-revision only, including existing photo promotion; audit failure is atomic", async (t) => {
  const db = await database(t);
  await change(db);
  await assign(db, "publish");
  const save = (revision: number | null, amount: number | null) =>
    value(
      db,
      `public.shopthie_catalog_draft_save('work-draft',$1,'Saved','Details',$2,'Studio','speakers',3)`,
      [revision, amount],
    );
  assert.equal(await save(null, null), "saved");
  await asTarget(db);
  assert.equal(await publish(db), "incomplete");
  await assert.rejects(save(0, 100), denied);
  await assert.rejects(copy(db), denied);
  await assert.rejects(price(db), denied);
  await assert.rejects(value(db, "public.shopthie_catalog_drafts()"), denied);
  await claims(db);
  assert.equal(await save(0, 12500), "saved");
  await db.exec(
    `reset role;insert into shopthie_private.catalog_product_images(product_id,asset_key,position,content_base64,width,height,alt,credit) values ('work-draft',gen_random_uuid(),0,'AA==',1,1,'test','test');set role authenticated`,
  );
  await asTarget(db);
  assert.equal(await publish(db), "stale");
  assert.deepEqual(await rows(db, "publish"), [
    {
      id: "work-draft",
      revision: 1,
      name: "Saved",
      description: "Details",
      price_minor: 12500,
      brand: "Studio",
      category: "speakers",
      demo_stock: 3,
    },
  ]);
  await db.exec(
    `reset role;create function public.omit_event() returns trigger language plpgsql as $$begin return null;end;$$;create trigger omit before insert on shopthie_private.catalog_audit for each row execute function public.omit_event();set role authenticated`,
  );
  await assert.rejects(publish(db, 1), { message: "work_unconfirmed" });
  await db.exec("reset role");
  assert.equal(
    await value(db, "exists(select from shopthie_private.catalog_products where id='work-draft')"),
    false,
  );
  assert.equal(
    await value(db, "(select draft from shopthie_private.catalog_product_images)"),
    true,
  );
  await db.exec("drop trigger omit on shopthie_private.catalog_audit; set role authenticated");
  assert.equal(await publish(db, 1), "saved");
  assert.equal(await publish(db, 1), "stale");
  await claims(db);
  await assign(db, "publish", false, 1);
  await asTarget(db);
  await assert.rejects(publish(db, 1), denied);
  await assert.rejects(rows(db, "publish"), denied);
  await db.exec("reset role");
  assert.equal(
    await value(db, "(select draft from shopthie_private.catalog_product_images)"),
    false,
  );
  assert.deepEqual(
    (
      await db.query(
        "select name,description,price_minor,revision from shopthie_private.catalog_products where id='work-draft'",
      )
    ).rows,
    [{ name: "Saved", description: "Details", price_minor: 12500, revision: 1 }],
  );
  assert.deepEqual(
    (await db.query("select actor_id,changed_fields from shopthie_private.catalog_audit")).rows,
    [{ actor_id: target, changed_fields: ["published"] }],
  );
});
const lookup = (db: DB) =>
  value(db, "public.shopthie_work_target('fixture_target','staff_assignment')");
const assign = (
  db: DB,
  scope: string,
  grant = true,
  generation = 0,
  role = scope === "employment" ? 0 : 1,
  status = 0,
) =>
  value(db, "public.shopthie_work_change($1,'Fixture_Target',$2,$3,$4,$5,$6,'staff_assignment')", [
    target,
    scope,
    grant,
    role,
    status,
    generation,
  ]);

test("private ACL, malformed input, stale proof and suppressed lifecycle audit fail closed", async (t) => {
  const db = await database(t);
  await db.exec("reset role");
  assert.equal(
    await value(
      db,
      `(select bool_and(not has_table_privilege(role,'shopthie_private.work_grants','select,insert,update,delete,truncate,references,trigger')) from unnest(array['anon','authenticated','service_role']) role)`,
    ),
    true,
  );
  assert.equal(
    await value(
      db,
      `(select bool_and(not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('service_role',p.oid,'execute') and has_function_privilege('authenticated',p.oid,'execute') = (p.proname not in ('work_lock','work_edit')) and p.proconfig @> array['search_path=""']) from pg_proc p where p.proname ~ '^(shopthie_)?work_')`,
    ),
    true,
  );
  await db.exec("set role authenticated");
  for (const input of [
    [target, "employment", null, 0, 0, 0, "staff_assignment"],
    [target, "owner", true, 0, 0, 0, "staff_assignment"],
    [target, "employment", true, 0, 0, -1, "staff_assignment"],
    [target, "employment", true, 0, 0, 0, null],
  ]) {
    await assert.rejects(
      value(db, "public.shopthie_work_change($1,'Fixture_Target',$2,$3,$4,$5,$6,$7)", input),
      { code: "22023" },
    );
  }
  await claims(db, { amr: [{ method: "totp", timestamp: Math.floor(Date.now() / 1000) - 301 }] });
  await assert.rejects(assign(db, "employment"), denied);
  await claims(db);
  await db.exec(
    `reset role;create function public.skip_audit() returns trigger language plpgsql as $$begin return null;end;$$;create trigger skip before insert on shopthie_private.audit_events for each row execute function public.skip_audit();set role authenticated`,
  );
  await assert.rejects(assign(db, "employment"), denied);
  await db.exec("reset role");
  assert.equal(await value(db, "exists(select from shopthie_private.work_grants)"), false);
});

test("live employee proof, denial on role/status reversal and explicit reissue", async (t) => {
  const db = await database(t);
  await assign(db, "employment");
  const now = Math.floor(Date.now() / 1000);
  for (const patch of [
    { aal: "aal1" },
    { amr: [] },
    { amr: [{ method: "totp", timestamp: now - 0.5 }] },
    {
      amr: [
        { method: "totp", timestamp: now },
        { method: "totp", timestamp: now + 500 },
      ],
    },
    { amr: [{ method: "totp", timestamp: now }, null] },
    { amr: { method: "totp", timestamp: now } },
    { exp: 253402300800 },
    { session_id: owner },
    { exp: 1 },
    { is_anonymous: true },
  ]) {
    await asTarget(db, patch);
    assert.equal(await access(db), null);
  }
  await asTarget(db);
  for (const sql of [
    "update auth.sessions set aal='aal1'",
    "update auth.sessions set not_after=now()",
    "update auth.sessions set factor_id=null",
    "delete from auth.sessions",
    "update auth.mfa_factors set factor_type='phone'",
    "update auth.mfa_factors set status='unverified'",
    "delete from auth.mfa_factors",
    "update auth.users set banned_until=now()+interval '1 day'",
    "update auth.users set deleted_at=now()",
    "update auth.users set email_confirmed_at=null",
    "update shopthie_private.app_modules set enabled=false where id='profiles'",
    `update shopthie_private.app_accounts set status='suspended' where user_id='${target}'`,
  ]) {
    await db.exec(`reset role;begin;${sql};set local role authenticated`);
    assert.equal(await access(db), null, sql);
    await db.exec("rollback;set role authenticated");
  }
  await claims(db);
  await change(db);
  await change(db, "customer", 1);
  await asTarget(db);
  assert.equal(await access(db), null);
  await claims(db);
  await assert.rejects(assign(db, "employment", true, 1), conflict);
  await assign(db, "employment", true, 1, 2);
  await db.exec(
    `reset role;update shopthie_private.app_accounts set status='suspended' where user_id='${target}';update shopthie_private.app_accounts set status='active' where user_id='${target}';set role authenticated`,
  );
  await asTarget(db);
  assert.equal(await access(db), null);
  await claims(db);
  await assert.rejects(assign(db, "employment", true, 2, 2), conflict);
  await assign(db, "employment", true, 2, 2, 2);
  await asTarget(db);
  assert.ok(await access(db));
  await db.exec(
    `reset role;delete from auth.mfa_factors where user_id='${target}';set role authenticated`,
  );
  await claims(db);
  assert.equal(await assign(db, "employment", false, 3, 2, 2), 4);
  await assert.rejects(assign(db, "employment", true, 4, 2, 2), denied);
});

test("Admin product rights fail closed on disabled dependencies, lost factor, role reversal and stale generations", async (t) => {
  const db = await database(t);
  await change(db);
  await assign(db, "pricing");
  await asTarget(db);
  await assert.rejects(
    value(db, "public.shopthie_work_price($1,1,$2,0,123)", [owner, product]),
    denied,
  );
  for (const sql of [
    "update shopthie_private.app_modules set enabled=false where id='product_catalog'",
    "update auth.sessions set factor_id=null",
    "update auth.users set banned_until=now()+interval '1 day'",
    "delete from shopthie_private.app_role_permissions where role_id='admin' and permission_id='staff.enter'",
  ]) {
    await db.exec(`reset role;begin;${sql};set local role authenticated`);
    assert.equal(await access(db), null, sql);
    await assert.rejects(price(db), denied);
    await db.exec("rollback;set role authenticated");
  }
  await claims(db);
  await change(db, "customer", 1);
  await change(db, "admin", 2);
  await asTarget(db);
  await assert.rejects(price(db), denied);
  await claims(db);
  assert.equal(await assign(db, "pricing", true, 1, 3), 2);
  await asTarget(db);
  await assert.rejects(price(db), denied);
  assert.equal(await price(db, 0, 0, 2), "saved");
});

test("employment is explicit, revocable and independent of shopping, Admin entry and C4", async (t) => {
  const db = await database(t);
  await asTarget(db);
  assert.equal(await access(db), null);
  assert.equal(
    await value(db, `public.shopthie_wishlist_change($1,0,'add','["google-pixel-8"]')`, [sid]),
    "saved",
  );
  await assert.rejects(assign(db, "employment"), denied);
  await claims(db);
  assert.deepEqual(await lookup(db), {
    subject: target,
    username: "Fixture_Target",
    role: "customer",
    revision: 0,
    status_revision: 0,
    grants: {},
  });
  assert.equal(await assign(db, "employment"), 1);
  await asTarget(db);
  const employment = {
    subject: target,
    role: "customer",
    session: sid,
    factor: targetFactor,
    grants: { employment: 1 },
  };
  assert.deepEqual(await access(db), employment);
  assert.equal(await value(db, "exists(select from public.shopthie_staff_entry())"), false);
  assert.equal(
    await value(db, "exists(select from public.shopthie_catalog_draft_access())"),
    false,
  );
  await claims(db);
  await value(
    db,
    `public.shopthie_catalog_draft_grant($1,'catalog_manager',true,0,'staff_assignment')`,
    [target],
  );
  await asTarget(db);
  assert.deepEqual(await access(db), employment);
  assert.equal(
    await value(db, "(select designation from public.shopthie_catalog_draft_access())"),
    "catalog_manager",
  );
  await claims(db);
  assert.equal(await assign(db, "employment", false, 1), 2);
  await asTarget(db);
  assert.equal(await access(db), null);
  assert.equal(
    await value(db, "(select designation from public.shopthie_catalog_draft_access())"),
    "catalog_manager",
  );
  assert.deepEqual(await value(db, "public.shopthie_wishlist_read()"), {
    session: sid,
    revision: 1,
    ids: ["google-pixel-8"],
  });
  await db.exec("reset role");
  assert.deepEqual(
    (
      await db.query(
        `select actor_id,target_id,outcome from shopthie_private.audit_events where event_type='work.employment' order by created_at`,
      )
    ).rows,
    ["grant", "revoke"].map((outcome) => ({ actor_id: owner, target_id: target, outcome })),
  );
});
