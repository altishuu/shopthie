import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { asActor } from "./auth-fixture.ts";
import { change, directory, fixture, owner, target, type DB } from "./staff-management-fixture.ts";

let db: DB;
let content: string;
const id = "local-image-test";
const original = "apple-airpods-max";
const one = "10000000-0000-4000-8000-000000000001";
const two = "10000000-0000-4000-8000-000000000002";
const three = "10000000-0000-4000-8000-000000000003";
const four = "10000000-0000-4000-8000-000000000004";
const enable = "update shopthie_private.app_modules set enabled=true where id='product_catalog'";
before(async () => {
  db = await fixture();
  await db.exec("set role authenticated");
  await change(db);
  await db.exec("reset role");
  for (const file of ["20261109170000_product_catalog", "20261212123355_product_visibility",
    "20261212123448_headphone_specifications", "20261212123732_product_drafts"])
    await db.exec(await readFile(new URL(`${file}.sql`, directory), "utf8"));
  await db.exec(await readFile(new URL("../../supabase/migrations/20261212124100_product_images.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../../supabase/migrations/20261212180000_product_images_reorder.sql", import.meta.url), "utf8"));
  content = (await sharp({ create: { width: 32, height: 24, channels: 3, background: "red" } }).webp().toBuffer()).toString("base64");
});
after(() => db?.close());

const value = async (sql: string, params: unknown[] = []) => (await db.query<{ value: unknown }>(sql, params)).rows[0].value;
const gallery = (product = id, draft = true) => value("select public.shopthie_fixture_gallery($1,$2) value", [product, draft]);
const asset = (key: string, preview = false) => value("select public.shopthie_fixture_photo($1,$2) value", [key, preview]);
const mutate = (revision: number, op: string, key: string | null, next: string | null = null,
  product = id, draft = true) => value("select public.shopthie_fixture_gallery_change($1,$2,$3,$4,$5,$6,$7) value", [
    product, draft, revision, op, key, next, next ? { content, width: 32, height: 24, alt: `Angle ${next.at(-1)}`, credit: "Fixture studio" } : null,
  ]);
const asOwner = () => asActor(db, "authenticated", { sub: owner, aal: "aal2" });

async function isolated(run: () => Promise<void>) {
  await db.exec("begin");
  try { await db.exec(enable); await run(); }
  finally { await db.exec("rollback"); }
}
async function denied(run: () => Promise<unknown>) {
  await db.exec("savepoint denied");
  await assert.rejects(run, { code: "42501" });
  await db.exec("rollback to denied; release savepoint denied");
}

const createDraft = () => value("select public.shopthie_catalog_draft_save($1,null,'Fixture speaker','Synthetic',100,'Fixture','speakers',1) value", [id]);
const publish = (rev: number) => value("select public.shopthie_catalog_draft_publish($1,$2) value", [id, rev]);

test("draft asset stays private until revision-checked publication, and hide removes public access", () => isolated(async () => {
  await asOwner();
  assert.equal(await createDraft(), "saved");
  assert.equal(await mutate(0, "add", null, one), "saved");
  assert.equal((await gallery() as { images: { key: string }[] }).images[0].key, one);
  assert.equal(await asset(one, true), content);
  await asActor(db, "anon");
  assert.equal(await asset(one), null);
  assert.equal(await asset(one, true), null);
  await asOwner();
  assert.equal(await publish(0), "saved");
  assert.equal(await publish(1), "stale");
  assert.equal(await mutate(0, "remove", one, null, id, false), "saved");
  await asActor(db, "anon");
  assert.equal(await asset(one), null);
}));

test("reorder preserves bytes, replace retires the old key, delete leaves no asset, stale writes and failed audit roll back", () => isolated(async () => {
  const edit = (rev: number, op: string, key: string | null, next?: string) => mutate(rev, op, key, next, original, false);
  await asOwner();
  assert.equal(await edit(0, "add", null, one), "saved");
  assert.equal(await edit(1, "add", null, two), "saved");
  assert.equal(await edit(2, "up", two), "saved");
  assert.equal(await edit(2, "remove", one), "stale");
  assert.deepEqual((await gallery(original, false) as { images: { key: string }[] }).images.map(({ key }) => key), [two, one]);
  assert.equal(await edit(3, "replace", one, three), "saved");
  assert.equal(await asset(one), null);
  assert.equal(await asset(three), content);
  await asOwner();
  assert.equal(await edit(4, "remove", two), "saved");
  assert.equal(await edit(5, "remove", three), "saved");
  assert.deepEqual(await gallery(original, false), { revision: 6, images: [] });
  await db.exec("reset role");
  assert.equal(await value("select count(*)::int value from shopthie_private.catalog_product_images"), 0);
}));

test("reorders a full gallery in both directions without colliding positions", () => isolated(async () => {
  const edit = (rev: number, op: string, key: string | null, next?: string) => mutate(rev, op, key, next, original, false);
  await asOwner();
  for (const [revision, key] of [one, two, three, four].entries()) assert.equal(await edit(revision, "add", null, key), "saved");
  assert.equal(await edit(4, "down", one), "saved");
  assert.deepEqual((await gallery(original, false) as { images: { key: string }[] }).images.map(({ key }) => key), [two, one, three, four]);
  assert.equal(await edit(5, "up", four), "saved");
  assert.deepEqual((await gallery(original, false) as { images: { key: string }[] }).images.map(({ key }) => key), [two, one, four, three]);
}));
test("gallery RPCs require current Owner MFA, deny direct table access, and cap rows at four", () => isolated(async () => {
  for (const [sub, aal] of [[target, "aal2"], [owner, "aal1"]]) {
    await asActor(db, "authenticated", { sub, aal });
    assert.ok(await gallery(original, false));
    await denied(() => mutate(0, "add", null, one, original, false));
    assert.equal(await asset(one, true), null);
  }
  await asActor(db, "anon");
  await denied(() => mutate(0, "add", null, one, original, false));
  await asOwner();
  await denied(() => db.query("select * from shopthie_private.catalog_product_images"));
  await createDraft();
  for (let i = 0; i < 4; i++) assert.equal(await mutate(i, "add", null, `${one.slice(0, -1)}${i}`), "saved");
  assert.equal(await mutate(4, "add", null, `${one.slice(0, -1)}9`), "full");
  assert.equal(await mutate(4, "up", `${one.slice(0, -1)}0`), "invalid");
  await db.exec("reset role; update shopthie_private.app_modules set enabled=false where id='product_catalog'");
  await asOwner();
  await denied(() => mutate(4, "remove", one));
}));
