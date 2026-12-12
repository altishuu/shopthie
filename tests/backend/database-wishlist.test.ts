import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { products } from "../../src/data/products.ts";
import { asActor, provision } from "./auth-fixture.ts";
import {
  directory,
  fixture,
  owner,
  session as ownerSession,
  type DB,
} from "./staff-management-fixture.ts";

let db: DB;
const user = "00000000-0000-4000-8000-000000000090";
const other = "00000000-0000-4000-8000-000000000091";
const session = "00000000-0000-4000-8000-000000000092";
const newSession = "00000000-0000-4000-8000-000000000093";
const otherSession = "00000000-0000-4000-8000-000000000094";
const [first, second, third] = products.map(({ id }) => id);
const enable = "update shopthie_private.app_modules set enabled=true where id='account_wishlist'";

before(async () => {
  db = await fixture();
  for (const file of [
    "20261109170000_product_catalog.sql",
    "20261109171000_product_visibility.sql",
    "20261109172000_headphone_specifications.sql",
  ])
    await db.exec(await readFile(new URL(file, directory), "utf8"));
  await provision(db, user);
  await provision(db, other);
  await db.query("update auth.users set email_confirmed_at=now() where id in ($1,$2)", [
    user,
    other,
  ]);
  for (const [actor, id] of [
    [user, session],
    [user, newSession],
    [other, otherSession],
  ])
    await db.query("insert into auth.sessions(id,user_id,aal) values ($1,$2,'aal1')", [id, actor]);
  await db.exec(await readFile(new URL("20261109175000_account_wishlist.sql", directory), "utf8"));
  await db.exec(await readFile(new URL("20261109176000_product_drafts.sql", directory), "utf8"));
});
after(async () => db?.close());

const signedIn = (sub = user, session_id = session, patch: Record<string, unknown> = {}) =>
  asActor(db, "authenticated", { sub, session_id, aal: "aal1", ...patch });
const read = async () =>
  (await db.query<{ value: unknown }>("select public.shopthie_wishlist_read() value")).rows[0]
    .value;
const change = async (op: string, ids: unknown, revision: number, token = session) =>
  (
    await db.query<{ value: string }>("select public.shopthie_wishlist_change($1,$2,$3,$4) value", [
      token,
      revision,
      op,
      ids,
    ])
  ).rows[0].value;
async function scenario(run: () => Promise<void>, enabled = true) {
  await db.exec("begin");
  try {
    if (enabled) await db.exec(enable);
    await run();
  } finally {
    await db.exec("rollback");
  }
}
async function denied(operation: () => Promise<unknown>) {
  await db.exec("savepoint denial");
  await assert.rejects(operation, { code: "42501" });
  await db.exec("rollback to denial; release savepoint denial");
}

test("wishlist is off by default", () =>
  scenario(async () => {
    await signedIn();
    await denied(read);
    await denied(() => change("import", [first], 0));
  }, false));

test("each account sees only its data and stale sessions cannot write", () =>
  scenario(async () => {
    await signedIn();
    assert.deepEqual(await read(), { session, revision: 0, ids: [] });
    assert.equal(await change("import", [first, first], 0), "saved");
    assert.deepEqual(await read(), { session, revision: 1, ids: [first] });
    await signedIn(other, otherSession);
    await denied(() => change("import", [second], 0));
    assert.deepEqual(await read(), { session: otherSession, revision: 0, ids: [] });
    assert.equal(await change("add", [second], 0, otherSession), "saved");
    await signedIn(user, newSession);
    await denied(() => change("remove", [first], 1));
    assert.deepEqual(await read(), { session: newSession, revision: 1, ids: [first] });
    await denied(() => db.query("select * from shopthie_private.account_wishlists"));
  }));

test("explicit import filters hidden and unknown IDs, merges duplicates, and never undoes removal", () =>
  scenario(async () => {
    await db.query("insert into shopthie_private.catalog_hidden_products values ($1)", [third]);
    await signedIn();
    assert.equal(await change("import", [first, first, second, third, "unknown"], 0), "saved");
    assert.deepEqual(await read(), { session, revision: 1, ids: [first, second].sort() });
    assert.equal(await change("remove", [first], 1), "saved");
    assert.equal(await change("import", [first, second], 1), "stale");
    assert.equal(await change("add", [first], 1), "stale");
    assert.equal(await change("import", [first, second, third], 2), "unchanged");
    assert.equal(await change("add", [first], 2), "saved");
    await db.exec("reset role");
    await db.query("delete from shopthie_private.catalog_hidden_products where product_id=$1", [
      third,
    ]);
    await db.query("insert into shopthie_private.catalog_hidden_products values ($1)", [first]);
    await signedIn();
    assert.deepEqual(await read(), { session, revision: 3, ids: [second] });
    assert.equal(await change("remove", [first], 3), "unchanged");
    await db.exec("reset role");
    await db.query("delete from shopthie_private.catalog_hidden_products where product_id=$1", [
      first,
    ]);
    await signedIn();
    assert.deepEqual(await read(), { session, revision: 3, ids: [first, second].sort() });
  }));

test("account wishlist admits authored products only after publication and respects hiding", () =>
  scenario(async () => {
    const id = "new-wishlist-speaker";
    await db.exec(
      "update shopthie_private.app_modules set enabled=true where id='product_catalog'",
    );
    const asOwner = () =>
      asActor(db, "authenticated", { sub: owner, session_id: ownerSession, aal: "aal2" });
    await asOwner();
    assert.deepEqual(
      (
        await db.query(
          "select public.shopthie_catalog_draft_save($1,null,'Demo speaker','Demo description',1250,'Demo','speakers',1) result",
          [id],
        )
      ).rows,
      [{ result: "saved" }],
    );
    await signedIn();
    assert.equal(await change("add", [id], 0), "unchanged");
    await asOwner();
    assert.deepEqual(
      (await db.query("select public.shopthie_catalog_draft_publish($1,0) result", [id])).rows,
      [{ result: "saved" }],
    );
    await signedIn();
    assert.equal(await change("add", [id], 0), "saved");
    assert.deepEqual(await read(), { session, revision: 1, ids: [id] });
    await asOwner();
    assert.deepEqual(
      (await db.query("select public.shopthie_catalog_set_visibility($1,1,true) result", [id]))
        .rows,
      [{ result: "saved" }],
    );
    await signedIn();
    assert.deepEqual(await read(), { session, revision: 1, ids: [] });
  }));

test("invalid payloads and non-live or restricted actors cannot modify the list", () =>
  scenario(async () => {
    await asActor(db, "anon");
    await denied(read);
    await denied(() => change("import", [first], 0));
    await signedIn();
    for (const bad of [[], null, [null], [[first]], ["x".repeat(81)], Array(21).fill(first)])
      await assert.rejects(
        async () => {
          await db.exec("savepoint invalid");
          try {
            await change("import", bad, 0);
          } finally {
            await db.exec("rollback to invalid; release savepoint invalid");
          }
        },
        { code: "22023" },
      );
    await signedIn(user, session, { is_anonymous: true });
    await denied(read);
    await signedIn(owner, ownerSession, { aal: "aal2" });
    await denied(read);
    await db.exec("reset role");
    await db.query("insert into auth.mfa_factors(user_id,status) values ($1,'verified')", [user]);
    await signedIn();
    await denied(read);
    await db.exec("reset role");
    await db.query("delete from auth.mfa_factors where user_id=$1", [user]);
    await db.query("update shopthie_private.app_accounts set status='suspended' where user_id=$1", [
      user,
    ]);
    await signedIn();
    await denied(read);
    await db.exec("reset role");
    await db.query("update shopthie_private.app_accounts set status='active' where user_id=$1", [
      user,
    ]);
    await db.query("update auth.sessions set not_after=now() - interval '1 second' where id=$1", [
      session,
    ]);
    await signedIn();
    await denied(read);
    await db.exec("reset role");
    await db.query("delete from auth.sessions where id=$1", [session]);
    await signedIn();
    await denied(read);
    await db.exec("reset role");
    await db.query("update auth.users set email_confirmed_at=null where id=$1", [user]);
    await signedIn(user, newSession);
    await denied(read);
  }));
