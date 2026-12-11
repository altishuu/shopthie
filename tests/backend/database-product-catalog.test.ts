import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { products } from "../../src/data/products.ts";
import { asActor, provision } from "./auth-fixture.ts";
import {
  change,
  directory,
  factor,
  fixture,
  owner,
  target,
  type DB,
} from "./staff-management-fixture.ts";

let db: DB;
const migration = "20261109170000_product_catalog.sql";
const id = products[0].id;
const customer = "00000000-0000-4000-8000-000000000099";
const publicRows = () => db.query("select * from public.shopthie_catalog_public() order by id");
const editorRows = () => db.query("select * from public.shopthie_catalog_editor() order by id");
const enable = "update shopthie_private.app_modules set enabled=true where id='product_catalog'";
const update = (parameters: unknown[]) =>
  db.query<{ result: string }>(
    "select public.shopthie_catalog_update($1,$2,$3,$4,$5) result",
    parameters,
  );
const edit = (revision = 0) => update([id, revision, "Fixture name", "Fixture description", 12345]);

before(async () => {
  db = await fixture();
  await db.exec("set role authenticated");
  await change(db);
  await db.exec("reset role");
  await provision(db, customer);
  await db.exec(await readFile(new URL(migration, directory), "utf8"));
});
after(async () => {
  await db?.close();
});

async function isolated(run: () => Promise<void>, enabled = true) {
  await db.exec("begin");
  try {
    if (enabled) await db.exec(enable);
    await run();
  } finally {
    await db.exec("rollback");
  }
}
async function denied(run: () => Promise<unknown>) {
  await db.exec("savepoint denied");
  await assert.rejects(run, { code: "42501" });
  await db.exec("rollback to denied; release savepoint denied");
}
const asOwner = () => asActor(db, "authenticated", { sub: owner, aal: "aal2" });

test("catalog migration seeds exactly the fixture and guests read only public fields", () =>
  isolated(async () => {
    await asActor(db, "anon");
    assert.deepEqual(
      (await publicRows()).rows,
      products
        .map(({ id, name, description, priceMinor, currency }) => ({
          id,
          name,
          description,
          price_minor: priceMinor,
          currency,
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    );
  }, false));

test("edits start disabled; an enabled actual edit is revisioned and audited while a stale/no-op edit is not", () =>
  isolated(async () => {
    await asOwner();
    await denied(() => edit());
    await db.exec(`reset role; ${enable}`);
    await asOwner();
    assert.equal((await edit()).rows[0].result, "saved");
    assert.equal((await edit()).rows[0].result, "stale");
    assert.equal((await edit(1)).rows[0].result, "unchanged");
    const row = (await publicRows()).rows.find((r) => (r as { id: string }).id === id);
    assert.deepEqual(row, {
      id,
      name: "Fixture name",
      description: "Fixture description",
      price_minor: 12345,
      currency: "USD",
    });
    await db.exec("reset role");
    assert.deepEqual(
      (
        await db.query(
          "select actor_id,product_id,revision,changed_fields from shopthie_private.catalog_audit",
        )
      ).rows,
      [
        {
          actor_id: owner,
          product_id: id,
          revision: 1,
          changed_fields: ["name", "description", "price_minor"],
        },
      ],
    );
  }, false));

test("Guest, Customer, Admin, and an insufficiently verified Owner cannot read revisions or edit", () =>
  isolated(async () => {
    for (const actor of [
      null,
      { sub: customer, aal: "aal1" },
      { sub: target, aal: "aal2" },
      { sub: owner, aal: "aal1" },
    ]) {
      await asActor(db, actor ? "authenticated" : "anon", actor ?? {});
      await denied(editorRows);
      await denied(() => edit());
    }
    await asOwner();
    assert.equal((await editorRows()).rows.length, products.length);
    await denied(() => db.query("select * from shopthie_private.catalog_audit"));
    await denied(() => db.exec("update shopthie_private.catalog_products set price_minor=1"));
    for (const revoke of [
      `delete from auth.mfa_factors where id='${factor}'`,
      "delete from shopthie_private.app_role_permissions where permission_id='catalog.edit'",
    ]) {
      await db.exec("reset role; savepoint revoked");
      await db.exec(revoke);
      await asOwner();
      await denied(() => edit());
      await db.exec("rollback to revoked; release savepoint revoked");
    }
  }));

test("invalid edits, including unknown IDs and out-of-range cents, write nothing", () =>
  isolated(async () => {
    await asOwner();
    for (const parameters of [
      ["missing", 0, "Name", "Description", 1],
      [id, -1, "Name", "Description", 1],
      [id, 0, "\u00a0", "Description", 1],
      [id, 0, "Name", "\u2007\ufeff", 1],
      [id, 0, "Name\u009f", "Description", 1],
      [id, 0, "Name", "a".repeat(2001), 1],
      [id, 0, "Name", "Description", -1],
      [id, 0, "Name", "Description", 10000000],
      [id, 0, "Name", "Description", null],
    ]) {
      assert.deepEqual(
        (await update(parameters)).rows,
        [{ result: "invalid" }],
        JSON.stringify(parameters),
      );
    }
    await db.exec("reset role");
    assert.deepEqual(
      (await db.query("select revision from shopthie_private.catalog_products where id=$1", [id]))
        .rows,
      [{ revision: 0 }],
    );
    assert.deepEqual((await db.query("select * from shopthie_private.catalog_audit")).rows, []);
  }));

test("a rejected or suppressed audit insert rolls back catalog values and revision", () =>
  isolated(async () => {
    for (const body of ["raise exception 'TEST audit rejection';", "return null;"]) {
      await db.exec(`
      savepoint install_hook;
      create function shopthie_private.test_catalog_audit() returns trigger language plpgsql as $$begin ${body} end;$$;
      create trigger test_catalog_audit before insert on shopthie_private.catalog_audit for each row execute function shopthie_private.test_catalog_audit();
    `);
      await asOwner();
      await db.exec("savepoint attempted_edit");
      await assert.rejects(() => edit(), { code: "P0001" });
      await db.exec("rollback to attempted_edit");
      assert.deepEqual(
        (
          await db.query(
            "select name, description, price_minor, revision from public.shopthie_catalog_editor() where id=$1",
            [id],
          )
        ).rows,
        [
          {
            name: products[0].name,
            description: products[0].description,
            price_minor: products[0].priceMinor,
            revision: 0,
          },
        ],
      );
      await db.exec("reset role");
      assert.deepEqual((await db.query("select * from shopthie_private.catalog_audit")).rows, []);
      await db.exec("rollback to install_hook; release savepoint install_hook");
    }
  }));
