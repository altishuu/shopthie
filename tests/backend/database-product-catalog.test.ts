import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { products } from "../../src/data/products.ts";
import { editableSpecificationFields } from "../../src/modules/product-catalog/service.ts";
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
const visibility = (revision: number, hidden: boolean, productId = id) =>
  db.query<{ result: string }>("select public.shopthie_catalog_set_visibility($1,$2,$3) result", [
    productId,
    revision,
    hidden,
  ]);

before(async () => {
  db = await fixture();
  await db.exec("set role authenticated");
  await change(db);
  await db.exec("reset role");
  await provision(db, customer);
  await db.exec(await readFile(new URL(migration, directory), "utf8"));
  await db.exec(
    await readFile(new URL("20261109171000_product_visibility.sql", directory), "utf8"),
  );
  await db.exec(
    await readFile(new URL("20261109172000_headphone_specifications.sql", directory), "utf8"),
  );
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

const specifications = (revision: number, omitted: unknown, productId = id) =>
  db.query<{ result: string }>("select public.shopthie_catalog_set_specs($1,$2,$3) result", [
    productId,
    revision,
    omitted,
  ]);
const specificationSnapshot = async () =>
  (
    await db.query<{ result: Record<string, unknown>[] }>(
      "select public.shopthie_catalog_snapshot_v2() result",
    )
  ).rows[0].result;

test("Owner controls publication of sourced headphone fields using the shared catalog revision", () =>
  isolated(async () => {
    await asOwner();
    for (const invalid of [null, ["chip", "chip"], [null], ["battery"], ["made_up"]]) {
      assert.equal((await specifications(0, invalid)).rows[0].result, "invalid");
    }
    assert.equal((await specifications(0, [], "google-pixel-8")).rows[0].result, "invalid");
    assert.equal((await specifications(0, [])).rows[0].result, "unchanged");
    assert.equal((await specifications(0, ["chip"])).rows[0].result, "saved");
    assert.equal((await edit()).rows[0].result, "stale");
    assert.equal((await specifications(0, [])).rows[0].result, "stale");
    assert.equal((await visibility(0, true)).rows[0].result, "stale");
    assert.equal((await specifications(1, ["chip"])).rows[0].result, "unchanged");
    assert.deepEqual(
      (
        await db.query(
          "select revision, omitted_specs from public.shopthie_catalog_editor_v3() where id=$1",
          [id],
        )
      ).rows,
      [{ revision: 1, omitted_specs: ["chip"] }],
    );
    await asActor(db, "anon");
    assert.deepEqual(
      (await specificationSnapshot()).find((row) => row.id === id),
      {
        id,
        name: products[0].name,
        description: products[0].description,
        currency: "USD",
        price_minor: products[0].priceMinor,
        omitted_specs: ["chip"],
      },
    );
    await asOwner();
    assert.equal((await visibility(1, true)).rows[0].result, "saved");
    await asActor(db, "anon");
    assert.deepEqual(
      (await specificationSnapshot()).find((row) => row.id === id),
      { id, hidden: true },
    );
    await asOwner();
    assert.equal((await specifications(2, [])).rows[0].result, "saved");
    assert.equal((await visibility(3, false)).rows[0].result, "saved");
    await asActor(db, "anon");
    assert.deepEqual(
      (await specificationSnapshot()).find((row) => row.id === id)?.omitted_specs,
      [],
    );
    await db.exec("reset role");
    assert.deepEqual(
      (
        await db.query(
          "select revision, actor_id, changed_fields from shopthie_private.catalog_audit order by revision",
        )
      ).rows,
      [
        { revision: 1, actor_id: owner, changed_fields: ["specification.chip"] },
        { revision: 2, actor_id: owner, changed_fields: ["hidden"] },
        { revision: 3, actor_id: owner, changed_fields: ["specification.chip"] },
        { revision: 4, actor_id: owner, changed_fields: ["restored"] },
      ],
    );
  }));

test("the database accepts exactly the verified field keys for every sourced product", () =>
  isolated(async () => {
    const allowed = await db.query<{ id: string; keys: string[] | null }>(
      "select id, shopthie_private.catalog_spec_keys(id) keys from shopthie_private.catalog_products",
    );
    assert.equal(allowed.rows.length, products.length);
    for (const { id, keys } of allowed.rows) {
      assert.deepEqual(
        keys ?? [],
        editableSpecificationFields(id).map(({ key }) => key),
      );
    }
  }));

test("hide and restore share the edit revision and audit without leaking hidden display fields", () =>
  isolated(async () => {
    await asOwner();
    assert.equal((await visibility(0, true)).rows[0].result, "saved");
    assert.equal((await visibility(0, false)).rows[0].result, "stale");
    assert.equal((await visibility(1, true)).rows[0].result, "unchanged");
    assert.equal((await visibility(0, true, "missing")).rows[0].result, "invalid");
    assert.equal((await edit()).rows[0].result, "stale");
    const ownerRow = () =>
      db.query("select id, hidden, revision from public.shopthie_catalog_editor_v2() where id=$1", [
        id,
      ]);
    assert.deepEqual((await ownerRow()).rows, [{ id, hidden: true, revision: 1 }]);
    await asActor(db, "anon");
    assert.equal((await publicRows()).rows.length, products.length - 1);
    const snapshot = async () =>
      (
        await db.query<{ result: { id: string }[] }>(
          "select public.shopthie_catalog_snapshot() result",
        )
      ).rows[0].result;
    const hidden = await snapshot();
    assert.equal(hidden.length, products.length);
    assert.deepEqual(
      hidden.find((row) => row.id === id),
      { id, hidden: true },
    );
    await asOwner();
    assert.equal((await edit(1)).rows[0].result, "saved");
    assert.deepEqual((await ownerRow()).rows, [{ id, hidden: true, revision: 2 }]);
    assert.equal((await visibility(1, false)).rows[0].result, "stale");
    assert.equal((await visibility(2, false)).rows[0].result, "saved");
    await asActor(db, "anon");
    assert.deepEqual(
      (await snapshot()).find((row) => row.id === id),
      {
        id,
        name: "Fixture name",
        description: "Fixture description",
        price_minor: 12345,
        currency: "USD",
      },
    );
    await db.exec("reset role");
    assert.deepEqual(
      (
        await db.query(
          "select product_id, actor_id, revision, changed_fields from shopthie_private.catalog_audit order by revision",
        )
      ).rows,
      [
        { product_id: id, actor_id: owner, revision: 1, changed_fields: ["hidden"] },
        {
          product_id: id,
          actor_id: owner,
          revision: 2,
          changed_fields: ["name", "description", "price_minor"],
        },
        { product_id: id, actor_id: owner, revision: 3, changed_fields: ["restored"] },
      ],
    );
  }));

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
    await denied(() => visibility(0, true));
    await denied(() => specifications(0, ["chip"]));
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
      await denied(() => db.query("select * from public.shopthie_catalog_editor_v2()"));
      await denied(() => db.query("select * from public.shopthie_catalog_editor_v3()"));
      await denied(() => edit());
      await denied(() => visibility(0, true));
      await denied(() => specifications(0, ["chip"]));
    }
    await asOwner();
    assert.equal((await editorRows()).rows.length, products.length);
    await denied(() => db.query("select * from shopthie_private.catalog_audit"));
    await denied(() => db.exec("update shopthie_private.catalog_products set price_minor=1"));
    await denied(() => db.exec("delete from shopthie_private.catalog_hidden_products"));
    await denied(() => db.exec("select * from shopthie_private.catalog_spec_omissions"));
    for (const revoke of [
      `delete from auth.mfa_factors where id='${factor}'`,
      "delete from shopthie_private.app_role_permissions where permission_id='catalog.edit'",
    ]) {
      await db.exec("reset role; savepoint revoked");
      await db.exec(revoke);
      await asOwner();
      await denied(() => edit());
      await denied(() => visibility(0, true));
      await denied(() => specifications(0, ["chip"]));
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
      await assert.rejects(() => visibility(0, true), { code: "P0001" });
      await db.exec("rollback to attempted_edit");
      await assert.rejects(() => specifications(0, ["chip"]), { code: "P0001" });
      await db.exec("rollback to attempted_edit");
      assert.deepEqual(
        (await specificationSnapshot()).find((row) => row.id === id)?.omitted_specs,
        [],
      );
      assert.equal((await publicRows()).rows.length, products.length);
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
