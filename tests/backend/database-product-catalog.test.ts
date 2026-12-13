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
  session,
  target,
  targetFactor,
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
    await readFile(new URL("20261212123355_product_visibility.sql", directory), "utf8"),
  );
  await db.exec(
    await readFile(new URL("20261212123448_headphone_specifications.sql", directory), "utf8"),
  );
  await db.exec(await readFile(new URL("20261212123515_catalog_history.sql", directory), "utf8"));
  await db.exec(
    await readFile(new URL("20261212123544_featured_collections.sql", directory), "utf8"),
  );
  await db.exec(await readFile(new URL("20261212123732_product_drafts.sql", directory), "utf8"));
  await db.exec(
    await readFile(new URL("20261212124005_catalog_source_parity.sql", directory), "utf8"),
  );
  await db.exec(
    await readFile(new URL("20261213093100_catalog_draft_delegation.sql", directory), "utf8"),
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

const featuredOrder = async () =>
  (await db.query<{ value: unknown }>("select public.shopthie_featured_collections() as value"))
    .rows[0].value;
const featuredEditor = async () =>
  (
    await db.query<{ value: unknown }>(
      "select public.shopthie_featured_collections_editor() as value",
    )
  ).rows[0].value;
const saveFeatured = async (revision: unknown, order: unknown) =>
  (
    await db.query<{ value: string }>(
      "select public.shopthie_featured_collections_save($1,$2) as value",
      [revision, order],
    )
  ).rows[0].value;
const defaultFeatured = ["headphones", "earbuds", "smartphones", "speakers"];

test("featured collections publish only the ordered slugs, independently from editing access", () =>
  isolated(async () => {
    await asActor(db, "anon");
    assert.deepEqual(await featuredOrder(), defaultFeatured);
    await denied(featuredEditor);
    await denied(() => saveFeatured(0, []));
    await denied(() => db.query("select * from shopthie_private.featured_collections"));
    await asOwner();
    await denied(() => db.query("select * from shopthie_private.featured_collections"));
    assert.deepEqual(await featuredEditor(), { revision: 0, slugs: defaultFeatured });
    assert.equal(await saveFeatured(0, defaultFeatured), "unchanged");
    const order = ["speakers", "headphones"];
    assert.equal(await saveFeatured(0, order), "saved");
    assert.equal(await saveFeatured(0, []), "stale");
    assert.deepEqual(await featuredEditor(), { revision: 1, slugs: order });
    await asActor(db, "anon");
    assert.deepEqual(await featuredOrder(), order);
    await asOwner();
    assert.equal(await saveFeatured(1, []), "saved");
    assert.deepEqual(await featuredOrder(), []);
  }));

test("featured editor rejects malformed orders and requires live Owner MFA and the existing edit capability", () =>
  isolated(async () => {
    await asOwner();
    for (const order of [null, [null], ["unknown"], ["speakers", "speakers"], [["earbuds"]]]) {
      assert.equal(await saveFeatured(0, order), "invalid");
    }
    assert.equal(await saveFeatured(-1, []), "invalid");
    for (const [sub, aal] of [
      [owner, "aal1"],
      [target, "aal2"],
      [customer, "aal2"],
    ]) {
      await asActor(db, "authenticated", { sub, aal });
      await denied(featuredEditor);
      await denied(() => saveFeatured(0, []));
    }
    await db.exec(
      "reset role; update shopthie_private.app_modules set enabled=false where id='product_catalog'",
    );
    await asOwner();
    await denied(featuredEditor);
    await denied(() => saveFeatured(0, []));
    assert.deepEqual(await featuredOrder(), defaultFeatured);
  }));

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

const draftId = "fixture-new-speaker";
const draftFields = [
  "Fixture Speaker",
  "A local synthetic speaker.",
  1299,
  "Fixture",
  "speakers",
  2,
];
const saveDraft = (id: string, revision: number | null, fields: unknown[]) =>
  db.query<{ result: string }>(
    "select public.shopthie_catalog_draft_save($1,$2,$3,$4,$5,$6,$7,$8) result",
    [id, revision, ...fields],
  );
const drafts = () => db.query("select * from public.shopthie_catalog_drafts()");
const publishDraft = (id: string, revision: number) =>
  db.query<{ result: string }>("select public.shopthie_catalog_draft_publish($1,$2) result", [
    id,
    revision,
  ]);
const publicationSnapshot = async () =>
  (
    await db.query<{ result: Record<string, unknown>[] }>(
      "select public.shopthie_catalog_snapshot_v3() result",
    )
  ).rows[0].result;

test("Owner grant and revoke of each draft designation is atomic and separately audited", () =>
  isolated(async () => {
    await db.query("update auth.users set email_confirmed_at=now() where id=$1", [customer]);
    await db.query("insert into auth.mfa_factors(user_id,status) values ($1,'verified')", [customer]);
    await db.exec("set role authenticated");
    assert.deepEqual(
      (
        await db.query<{ result: unknown }>(
          "select public.shopthie_catalog_draft_grant($1,$2,$3,$4,$5) result",
          [target, "admin", true, 1, "staff_assignment"],
        )
      ).rows[0].result,
      { subject: target, designation: "admin", action: "grant", role_revision: 1 },
    );
    assert.deepEqual(
      (
        await db.query<{ result: unknown }>(
          "select public.shopthie_catalog_draft_grant($1,$2,$3,$4,$5) result",
          [customer, "catalog_manager", true, 0, "staff_assignment"],
        )
      ).rows[0].result,
      { subject: customer, designation: "catalog_manager", action: "grant", role_revision: 0 },
    );
    await db.exec("reset role");
    assert.deepEqual(
      (
        await db.query(
          `select actor_id, subject_id, designation, action, role_revision, reason_category
           from shopthie_private.catalog_draft_grant_audit order by created_at, id`,
        )
      ).rows,
      [
        {
          actor_id: owner,
          subject_id: target,
          designation: "admin",
          action: "grant",
          role_revision: 1,
          reason_category: "staff_assignment",
        },
        {
          actor_id: owner,
          subject_id: customer,
          designation: "catalog_manager",
          action: "grant",
          role_revision: 0,
          reason_category: "staff_assignment",
        },
      ],
    );
    await db.exec("reset role");
    await asActor(db, "authenticated", { sub: target, aal: "aal2" });
    await denied(() =>
      db.query("select public.shopthie_catalog_draft_grant($1,$2,$3,$4,$5)", [
        customer,
        "catalog_manager",
        true,
        0,
        "staff_assignment",
      ]),
    );
    await db.exec("reset role");
    const now = Math.floor(Date.now() / 1000);
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({
        sub: owner,
        session_id: session,
        aal: "aal2",
        exp: now + 3600,
        amr: [{ method: "totp", timestamp: now }],
      }),
    ]);
    await db.exec("set local role authenticated");
    for (const [subject, designation] of [
      [target, "admin"],
      [customer, "catalog_manager"],
    ] as const) {
      assert.deepEqual(
        (
          await db.query<{ result: unknown }>(
            "select public.shopthie_catalog_draft_grant($1,$2,$3,$4,$5) result",
            [subject, designation, false, designation === "admin" ? 1 : 0, "account_security"],
          )
        ).rows[0].result,
        {
          subject,
          designation,
          action: "revoke",
          role_revision: designation === "admin" ? 1 : 0,
        },
      );
    }
    await db.exec("reset role");
    assert.deepEqual(
      (
        await db.query(
          `select actor_id, subject_id, designation, action, role_revision, reason_category
           from shopthie_private.catalog_draft_grant_audit order by created_at, id`,
        )
      ).rows,
      [
        {
          actor_id: owner,
          subject_id: target,
          designation: "admin",
          action: "grant",
          role_revision: 1,
          reason_category: "staff_assignment",
        },
        {
          actor_id: owner,
          subject_id: customer,
          designation: "catalog_manager",
          action: "grant",
          role_revision: 0,
          reason_category: "staff_assignment",
        },
        {
          actor_id: owner,
          subject_id: target,
          designation: "admin",
          action: "revoke",
          role_revision: 1,
          reason_category: "account_security",
        },
        {
          actor_id: owner,
          subject_id: customer,
          designation: "catalog_manager",
          action: "revoke",
          role_revision: 0,
          reason_category: "account_security",
        },
      ],
    );
  }));

test("designated Admin can create and edit private draft content but cannot set prices or publish", () =>
  isolated(async () => {
    await db.query(
      `insert into shopthie_private.catalog_draft_grants(user_id, designation, role_revision)
      select user_id, 'admin', role_revision from shopthie_private.app_user_roles where user_id=$1`,
      [target],
    );
    await db.exec("reset role");
    await asActor(db, "authenticated", { sub: target, aal: "aal2" });
    const textFields = ["Private speaker", "First draft", null, "Fixture", "speakers", null];
    assert.equal((await saveDraft(draftId, null, textFields)).rows[0].result, "saved");
    assert.equal(
      (await saveDraft(draftId, 0, ["Edited speaker", ...textFields.slice(1)])).rows[0].result,
      "saved",
    );
    assert.equal((await drafts()).rows.length, 1);
    await denied(() => saveDraft(draftId, 1, draftFields));
    await denied(() => publishDraft(draftId, 1));
    await denied(() => edit());
    await denied(editorRows);
    assert.ok(!(await publicationSnapshot()).some((row) => row.id === draftId));
  }));

const draftAccess = () => db.query("select * from public.shopthie_catalog_draft_access()");
const grantDrafts = (subject: string, designation: string) =>
  db.query(
    `insert into shopthie_private.catalog_draft_grants(user_id, designation, role_revision)
    select user_id, $2, role_revision from shopthie_private.app_user_roles where user_id=$1`,
    [subject, designation],
  );
const contentFields = (name: string) => [
  name,
  "A private draft.",
  null,
  "Fixture",
  "speakers",
  null,
];

test("Catalog Manager drafts preserve Owner commerce fields and audit the verified actor", () =>
  isolated(async () => {
    await db.query("update auth.users set email_confirmed_at=now() where id=$1", [customer]);
    await db.query("insert into auth.mfa_factors(user_id,status) values ($1,'verified')", [
      customer,
    ]);
    await grantDrafts(customer, "catalog_manager");
    const asManager = () => asActor(db, "authenticated", { sub: customer, aal: "aal2" });
    await asManager();
    assert.deepEqual((await draftAccess()).rows, [
      { user_id: customer, designation: "catalog_manager" },
    ]);
    assert.equal((await db.query("select * from public.shopthie_staff_entry()")).rows.length, 0);
    assert.equal(
      (await saveDraft(draftId, null, contentFields("New speaker"))).rows[0].result,
      "saved",
    );
    await asOwner();
    assert.equal((await saveDraft(draftId, 0, draftFields)).rows[0].result, "saved");
    await asManager();
    assert.equal((await saveDraft(draftId, 0, contentFields("Stale"))).rows[0].result, "stale");
    assert.equal((await saveDraft(draftId, 1, contentFields("Renamed"))).rows[0].result, "saved");
    assert.equal(
      (await saveDraft(draftId, 2, contentFields("Renamed"))).rows[0].result,
      "unchanged",
    );
    assert.deepEqual((await drafts()).rows, [
      {
        id: draftId,
        revision: 2,
        name: "Renamed",
        description: "A private draft.",
        price_minor: 1299,
        brand: "Fixture",
        category: "speakers",
        demo_stock: 2,
      },
    ]);
    await denied(() => saveDraft(draftId, 2, [null, null, null, null, null, 0]));
    await denied(() => publishDraft(draftId, 2));
    await denied(editorRows);
    await denied(featuredEditor);
    await denied(() => visibility(0, true));
    await denied(() => db.query("select * from shopthie_private.catalog_draft_audit"));
    await denied(() => db.query("delete from shopthie_private.catalog_draft_grants"));
    await asOwner();
    assert.equal((await publishDraft(draftId, 2)).rows[0].result, "saved");
    await asManager();
    assert.deepEqual((await drafts()).rows, []);
    assert.equal(
      (await saveDraft(draftId, 2, contentFields("Already live"))).rows[0].result,
      "stale",
    );
    await db.exec("reset role");
    assert.deepEqual(
      (
        await db.query(`select revision, actor_id, designation, event_type
      from shopthie_private.catalog_draft_audit order by revision`)
      ).rows,
      [
        {
          revision: 0,
          actor_id: customer,
          designation: "catalog_manager",
          event_type: "draft_created",
        },
        { revision: 1, actor_id: owner, designation: "owner", event_type: "draft_edited" },
        {
          revision: 2,
          actor_id: customer,
          designation: "catalog_manager",
          event_type: "draft_edited",
        },
      ],
    );
  }));

test("a designation stops on lost MFA, account suspension, grant removal or membership change", () =>
  isolated(async () => {
    const asAdmin = (aal = "aal2") => asActor(db, "authenticated", { sub: target, aal });
    const verifyDenied = async () => {
      assert.deepEqual((await draftAccess()).rows, []);
      await denied(drafts);
      await denied(() => saveDraft(draftId, null, contentFields("Denied")));
    };
    await asAdmin();
    await verifyDenied();
    await db.exec("reset role");
    await grantDrafts(target, "admin");
    await asAdmin("aal1");
    await verifyDenied();
    await asAdmin();
    assert.equal((await draftAccess()).rows.length, 1);
    const alter = async (sql: string, id = target) => {
      await db.exec("reset role");
      await db.query(sql, [id]);
      await db.exec("set role authenticated");
    };
    await alter("delete from auth.mfa_factors where id=$1", targetFactor);
    await verifyDenied();
    await db.exec("reset role");
    await db.query("insert into auth.mfa_factors(id,user_id,status) values ($1,$2,'verified')", [
      targetFactor,
      target,
    ]);
    await alter("update shopthie_private.app_accounts set status='suspended' where user_id=$1");
    await verifyDenied();
    await alter("update shopthie_private.app_accounts set status='active' where user_id=$1");
    assert.equal((await draftAccess()).rows.length, 1);
    await alter("delete from shopthie_private.catalog_draft_grants where user_id=$1");
    await verifyDenied();
    await db.exec("reset role");
    await grantDrafts(target, "admin");
    await alter("update shopthie_private.app_user_roles set role_id='customer' where user_id=$1");
    await alter("update shopthie_private.app_user_roles set role_id='admin' where user_id=$1");
    await verifyDenied();
  }));

test("a suppressed draft audit rolls back the edit", () =>
  isolated(async () => {
    await grantDrafts(target, "admin");
    await db.exec("reset role");
    await asActor(db, "authenticated", { sub: target, aal: "aal2" });
    assert.equal(
      (await saveDraft(draftId, null, contentFields("Original"))).rows[0].result,
      "saved",
    );
    await db.exec(`reset role;
      create function shopthie_private.skip_draft_audit() returns trigger language plpgsql as $$ begin return null; end $$;
      create trigger skip_draft_audit before insert on shopthie_private.catalog_draft_audit
        for each row execute function shopthie_private.skip_draft_audit();
      set role authenticated;
      savepoint audit_failure;`);
    await assert.rejects(() => saveDraft(draftId, 0, contentFields("Not written")), {
      code: "P0001",
    });
    await db.exec("rollback to audit_failure");
    assert.deepEqual(
      (await drafts()).rows.map((row) => Object.values(row as Record<string, unknown>).slice(1, 3)),
      [[0, "Original"]],
    );
  }));

test("a saved incomplete draft stays private and cannot be published", () =>
  isolated(async () => {
    await asOwner();
    assert.equal((await saveDraft(id, null, draftFields)).rows[0].result, "taken");
    assert.equal(
      (await saveDraft(draftId, null, ["Private name", null, null, null, null, null])).rows[0]
        .result,
      "saved",
    );
    assert.equal((await drafts()).rows.length, 1);
    assert.equal((await publishDraft(draftId, 0)).rows[0].result, "incomplete");
    await asActor(db, "anon");
    await denied(drafts);
    assert.equal(
      (await publicationSnapshot()).some((row) => row.id === draftId),
      false,
    );
    assert.equal(
      (await specificationSnapshot()).some((row) => row.id === draftId),
      false,
    );
    assert.equal((await publicRows()).rows.length, products.length);
  }));

test("publish moves only the current complete revision to the public catalog and existing editor", () =>
  isolated(async () => {
    await asOwner();
    assert.equal((await saveDraft(draftId, null, draftFields)).rows[0].result, "saved");
    assert.equal((await saveDraft(draftId, null, draftFields)).rows[0].result, "taken");
    assert.equal(
      (await saveDraft(draftId, 0, [...draftFields.slice(0, 5), 0])).rows[0].result,
      "saved",
    );
    assert.equal((await publishDraft(draftId, 0)).rows[0].result, "stale");
    assert.equal((await publishDraft(draftId, 1)).rows[0].result, "saved");
    assert.equal((await publishDraft(draftId, 1)).rows[0].result, "stale");
    assert.equal((await drafts()).rows.length, 0);
    assert.equal((await editorRows()).rows.length, products.length + 1);
    assert.equal((await saveDraft(draftId, null, draftFields)).rows[0].result, "taken");
    await denied(() => db.query("select * from shopthie_private.catalog_product_entries"));
    await asActor(db, "anon");
    assert.deepEqual(
      (await publicationSnapshot()).find((row) => row.id === draftId),
      {
        id: draftId,
        name: draftFields[0],
        description: draftFields[1],
        price_minor: 1299,
        currency: "USD",
        omitted_specs: [],
        brand: "Fixture",
        category: "speakers",
        demo_stock: 0,
      },
    );
    await asOwner();
    assert.equal((await visibility(1, true, draftId)).rows[0].result, "saved");
    await asActor(db, "anon");
    assert.deepEqual(
      (await publicationSnapshot()).find((row) => row.id === draftId),
      { id: draftId, hidden: true },
    );
  }));

test("draft RPCs refuse invalid fields and require a current Owner with MFA and catalog capability", () =>
  isolated(async () => {
    await asOwner();
    for (const fields of [
      ["Bad\u009f", ...draftFields.slice(1)],
      [...draftFields.slice(0, 2), 10_000_000, ...draftFields.slice(3)],
      [...draftFields.slice(0, 4), "unknown-category", 1],
      [...draftFields.slice(0, 5), 6],
    ])
      assert.equal((await saveDraft(draftId, null, fields)).rows[0].result, "invalid");
    assert.equal((await saveDraft(`${draftId}\n`, null, draftFields)).rows[0].result, "invalid");
    assert.deepEqual((await drafts()).rows, []);
    assert.equal((await saveDraft(draftId, null, draftFields)).rows[0].result, "saved");
    assert.equal((await saveDraft(draftId, 0, draftFields)).rows[0].result, "unchanged");
    for (const [sub, aal] of [
      [owner, "aal1"],
      [target, "aal2"],
      [customer, "aal2"],
    ]) {
      await asActor(db, "authenticated", { sub, aal });
      await denied(drafts);
      await denied(() => saveDraft(draftId, 0, draftFields));
      await denied(() => publishDraft(draftId, 0));
    }
    await db.exec(
      "reset role; update shopthie_private.app_modules set enabled=false where id='product_catalog'",
    );
    await asOwner();
    await denied(drafts);
    await denied(() => publishDraft(draftId, 0));
  }));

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
      assert.equal((await saveDraft(draftId, null, draftFields)).rows[0].result, "saved");
      await db.exec("savepoint attempted_edit");
      await assert.rejects(() => edit(), { code: "P0001" });
      await db.exec("rollback to attempted_edit");
      await assert.rejects(() => visibility(0, true), { code: "P0001" });
      await db.exec("rollback to attempted_edit");
      await assert.rejects(() => specifications(0, ["chip"]), { code: "P0001" });
      await db.exec("rollback to attempted_edit");
      await assert.rejects(() => publishDraft(draftId, 0), { code: "P0001" });
      await db.exec("rollback to attempted_edit");
      assert.equal((await drafts()).rows.length, 1);
      assert.equal(
        (await publicationSnapshot()).some(({ id }) => id === draftId),
        false,
      );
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

async function history(product: string | null = null, revision: number | null = null) {
  return (
    await db.query<{
      result: {
        product_id: string;
        revision: number;
        changed_fields: string[];
        created_at: string;
      }[];
    }>("select public.shopthie_catalog_history($1,$2) result", [product, revision])
  ).rows[0].result;
}

test("catalog history projects only recorded non-personal fields from successful writes", () =>
  isolated(async () => {
    await asOwner();
    assert.deepEqual(await history(), []);
    assert.equal((await edit()).rows[0].result, "saved");
    assert.equal((await edit(1)).rows[0].result, "unchanged");
    assert.equal((await visibility(1, true)).rows[0].result, "saved");
    assert.equal((await visibility(2, false)).rows[0].result, "saved");
    assert.equal((await specifications(3, ["chip"])).rows[0].result, "saved");
    const records = await history();
    assert.deepEqual(
      records.map(({ changed_fields }) => changed_fields),
      [["specification.chip"], ["restored"], ["hidden"], ["name", "description", "price_minor"]],
    );
    await db.exec("reset role");
    assert.deepEqual(
      records,
      (
        await db.query<{ result: unknown }>(`select jsonb_agg(jsonb_build_object(
        'product_id', product_id, 'revision', revision, 'changed_fields', changed_fields,
        'created_at', to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      ) order by revision desc) result from shopthie_private.catalog_audit`)
      ).rows[0].result,
    );
  }));

test("catalog history uses a fixed keyset page across timestamp ties and newer inserts", () =>
  isolated(async () => {
    const second = "bose-quietcomfort-25";
    await db.query(
      `insert into shopthie_private.catalog_audit
      select $1::text, n, $3::uuid, array['name'], '2026-01-01T00:00:00.123456Z'::timestamptz
      from generate_series(1, 11) n
      union all select $2, n, $3, array['hidden'], '2026-01-01T00:00:00.123456Z'
      from generate_series(1, 10) n`,
      [id, second, owner],
    );
    await db.query(
      `insert into shopthie_private.catalog_audit values
      ($1, 12, $2, array['name'], '2026-01-01T00:00:00.123455Z')`,
      [id, owner],
    );
    await asOwner();
    const page = await history();
    assert.equal(page.length, 21); // 20 visible + one lookahead
    assert.deepEqual(
      page.map(({ product_id, revision }) => [product_id, revision]),
      [
        ...Array.from({ length: 10 }, (_, i) => [second, 10 - i]),
        ...Array.from({ length: 11 }, (_, i) => [id, 11 - i]),
      ],
    );
    await db.exec("reset role");
    await db.query(
      `insert into shopthie_private.catalog_audit values
      ($1, 13, $2, array['name'], '2026-01-01T00:00:00.123457Z')`,
      [id, owner],
    );
    await asOwner();
    const cursor = page[19];
    const older = await history(cursor.product_id, cursor.revision);
    assert.deepEqual(
      older.map(({ product_id, revision }) => [product_id, revision]),
      [
        [id, 1],
        [id, 12],
      ],
    );
    assert.deepEqual(await history(id, 12), []);
    for (const [product, revision] of [
      [null, 1],
      [id, null],
      [id, 0],
      ["unknown", 1],
    ] as const) {
      await db.exec("savepoint invalid_cursor");
      await assert.rejects(() => history(product, revision), { code: "22023" });
      await db.exec("rollback to invalid_cursor; release savepoint invalid_cursor");
    }
  }));

test("catalog history requires live Owner access and is not a private-table grant", () =>
  isolated(async () => {
    await asOwner();
    assert.equal((await edit()).rows[0].result, "saved");
    for (const [role, claims] of [
      ["anon", {}],
      ["authenticated", { sub: customer, aal: "aal1" }],
      ["authenticated", { sub: target, aal: "aal2" }],
      ["authenticated", { sub: owner, aal: "aal1" }],
    ] as const) {
      await asActor(db, role, claims);
      await denied(() => history());
      await denied(() => db.query("select shopthie_private.catalog_history(null,null)"));
    }
    await asOwner();
    await db.exec("set local role service_role");
    await denied(() => history());
    await denied(() => db.query("select shopthie_private.catalog_history(null,null)"));
    await asOwner();
    assert.equal((await history()).length, 1);
    await denied(() => db.query("select * from shopthie_private.catalog_audit"));
    for (const disable of [
      `delete from auth.mfa_factors where id='${factor}'`,
      "delete from shopthie_private.app_role_permissions where permission_id='catalog.edit'",
      "update shopthie_private.app_modules set enabled=false where id='product_catalog'",
    ]) {
      await db.exec("reset role; savepoint unavailable");
      await db.exec(disable);
      await asOwner();
      await denied(() => history());
      await db.exec("rollback to unavailable; release savepoint unavailable");
    }
  }));
