import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { asActor, provision } from "../backend/auth-fixture.ts";
import {
  change,
  directory,
  factor,
  fixture,
  owner,
  target,
  targetFactor,
} from "../backend/staff-management-fixture.ts";

// TEST ONLY. Loopback provider boundary plus actual local SQL; not native Supabase Auth.
const db = await fixture();
await db.exec("set role authenticated");
await change(db);
await db.exec("reset role");
const customer = "00000000-0000-4000-8000-000000000099";
const wishlistFixture = process.env.SHOPTHIE_WISHLIST_BROWSER_TEST === "1";
const inventoryFixture = process.env.SHOPTHIE_INVENTORY_BROWSER_TEST === "1";
const ordersFixture = inventoryFixture && process.env.SHOPTHIE_ORDERS_BROWSER_TEST === "1";
const workspaceFixture = inventoryFixture || process.env.SHOPTHIE_WORKSPACE_BROWSER_TEST === "1";
const wishlistOther = "00000000-0000-4000-8000-000000000098";
const pendingShopper = "00000000-0000-4000-8000-000000000097";
const pendingFactor = "00000000-0000-4000-8000-000000000096";
const manager = "00000000-0000-4000-8000-000000000095";
const managerFactor = "00000000-0000-4000-8000-000000000094";
const employee = "00000000-0000-4000-8000-000000000091";
const employeeFactor = "00000000-0000-4000-8000-000000000090";
await provision(db, customer);
if (workspaceFixture) {
  // Dedicated write targets keep a failed role or status test from locking out later sessions.
  const roleTarget = "00000000-0000-4000-8000-000000000093";
  const statusTarget = "00000000-0000-4000-8000-000000000092";
  await provision(db, roleTarget);
  await provision(db, statusTarget);
  await db.query("update auth.users set email_confirmed_at=now() where id in ($1,$2)", [
    roleTarget,
    statusTarget,
  ]);
  await db.query("insert into auth.mfa_factors(user_id,status) values ($1,'verified')", [
    roleTarget,
  ]);
  await db.query(
    "insert into shopthie_private.profiles(user_id,username) values ($1,'Role_Test'), ($2,'Status_Test')",
    [roleTarget, statusTarget],
  );
  await db.query("update auth.users set email_confirmed_at=now() where id=$1", [customer]);
  await db.query(
    "insert into shopthie_private.profiles(user_id,username) values ($1,'Fixture_Customer')",
    [customer],
  );
}
const migration = new URL("20261109170000_product_catalog.sql", directory);
await db.exec(await readFile(migration, "utf8"));
await db.exec(await readFile(new URL("20261212123355_product_visibility.sql", directory), "utf8"));
await db.exec(
  await readFile(new URL("20261212123448_headphone_specifications.sql", directory), "utf8"),
);
await db.exec(await readFile(new URL("20261212123515_catalog_history.sql", directory), "utf8"));
await db.exec(
  await readFile(new URL("20261212123544_featured_collections.sql", directory), "utf8"),
);
await db.exec("update shopthie_private.app_modules set enabled=true where id='product_catalog'");
if (wishlistFixture) {
  await provision(db, pendingShopper);
  await db.query("update auth.users set email_confirmed_at=now() where id=$1", [pendingShopper]);
  await db.query("insert into auth.mfa_factors(id,user_id,status) values ($1,$2,'verified')", [
    pendingFactor,
    pendingShopper,
  ]);
  await provision(db, wishlistOther);
  await db.query("update auth.users set email_confirmed_at=now() where id in ($1,$2)", [
    customer,
    wishlistOther,
  ]);
  await db.exec(await readFile(new URL("20261212123630_account_wishlist.sql", directory), "utf8"));
  await db.exec("update shopthie_private.app_modules set enabled=true where id='account_wishlist'");
}
await db.exec(await readFile(new URL("20261212123732_product_drafts.sql", directory), "utf8"));
await db.exec(await readFile(new URL("20261212124100_product_images.sql", directory), "utf8"));
if (workspaceFixture) {
  await db.exec(
    await readFile(new URL("20261213093100_catalog_draft_delegation.sql", directory), "utf8"),
  );
  for (const file of [
    "20261216153000_work_access.sql",
    "20261216153100_work_catalog.sql",
    "20261217055900_shift_access.sql",
    "20261217060000_shifts.sql",
    "20261217081000_inventory.sql",
    "20261217090000_procurement.sql",
  ]) {
    await db.exec(await readFile(new URL(file, directory), "utf8"));
  }
  if (ordersFixture) {
    await db.exec(await readFile(new URL("20261218010000_orders.sql", directory), "utf8"));
    await db.exec(await readFile(new URL("20261218020000_fulfillment.sql", directory), "utf8"));
    await db.exec(
      "update shopthie_private.app_modules set enabled=true where id in ('orders','fulfillment')",
    );
  }
  if (inventoryFixture)
    await db.exec(
      "update shopthie_private.app_modules set enabled=true where id in ('inventory','procurement')",
    );
  await provision(db, employee);
  await db.query("update auth.users set email_confirmed_at=now() where id=$1", [employee]);
  await db.query("insert into auth.mfa_factors(id,user_id,status) values ($1,$2,'verified')", [
    employeeFactor,
    employee,
  ]);
  await db.query(
    "insert into shopthie_private.profiles(user_id,username) values ($1,'Fixture_Employee')",
    [employee],
  );
  await provision(db, manager);
  await db.query("update auth.users set email_confirmed_at=now() where id=$1", [manager]);
  await db.query("insert into auth.mfa_factors(id,user_id,status) values ($1,$2,'verified')", [
    managerFactor,
    manager,
  ]);
  await db.query(
    "insert into shopthie_private.catalog_draft_grants(user_id,designation,role_revision) values ($1,'catalog_manager',0)",
    [manager],
  );
}
await db.exec(
  "create temporary table catalog_seed as select * from shopthie_private.catalog_products",
);

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const sessions = Object.entries({
  owner,
  "owner-aal1": owner,
  admin: target,
  customer,
  ...(workspaceFixture
    ? {
        "owner-stale": owner,
        manager,
        employee,
        "employee-aal1": employee,
        "employee-phone": employee,
      }
    : {}),
  ...(wishlistFixture
    ? {
        "customer-new-session": customer,
        "wishlist-other": wishlistOther,
        "pending-shopper": pendingShopper,
      }
    : {}),
}).map(([role, id], index) => {
  const customerSession = id === customer || id === wishlistOther;
  const aal = customerSession || id === pendingShopper || role.endsWith("-aal1") ? "aal1" : "aal2";
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 3600;
  const claims = {
    sub: id,
    aal,
    exp,
    ...(workspaceFixture && aal === "aal2"
      ? { amr: [{ method: "totp", timestamp: now - (role === "owner-stale" ? 600 : 0) }] }
      : {}),
    role: "authenticated",
    session_id: `00000000-0000-4000-8000-${String(40 + index).padStart(12, "0")}`,
  };
  const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
  const token = `${unsigned}.${createHmac("sha256", "local test provider only").update(unsigned).digest("base64url")}`;
  const user = {
    id,
    email: `${role}@example.invalid`,
    email_confirmed_at: "2026-01-01T00:00:00Z",
    factors: customerSession
      ? []
      : [
          {
            id:
              id === owner
                ? factor
                : id === manager
                  ? managerFactor
                  : id === employee
                    ? employeeFactor
                    : id === pendingShopper
                      ? pendingFactor
                      : targetFactor,
            status: "verified",
            // Deliberate provider/DB mismatch: SQL alone would accept this session.
            factor_type: role === "employee-phone" ? "phone" : "totp",
          },
        ],
  };
  const cookie = `base64-${encode({ access_token: token, refresh_token: "fixture-refresh", token_type: "bearer", expires_at: exp, user })}`;
  return { role, claims, token, user, cookie };
});

if (wishlistFixture || workspaceFixture) {
  for (const { claims, user } of sessions) {
    await db.query(
      "insert into auth.sessions(id,user_id,aal,factor_id,created_at) values ($1,$2,$3,$4,now()-interval '1 hour')",
      [
        claims.session_id,
        claims.sub,
        claims.aal,
        claims.aal === "aal2" ? user.factors[0].id : null,
      ],
    );
  }
}

const identifier = ["p_id", "p_revision", "p_name", "p_description", "p_price_minor"];
const visibility = ["p_id", "p_revision", "p_hidden"];
const specifications = ["p_id", "p_revision", "p_omitted"];
const cursor = ["p_before_product", "p_before_revision"];
const rpc = new Map([
  ["shopthie_fixture_gallery", "select public.shopthie_fixture_gallery($1,$2) result"],
  [
    "shopthie_fixture_gallery_change",
    "select public.shopthie_fixture_gallery_change($1,$2,$3,$4,$5,$6,$7) result",
  ],
  ["shopthie_fixture_photo", "select public.shopthie_fixture_photo($1,$2) result"],
  ["shopthie_actor_context", "select * from public.shopthie_actor_context()"],
  ["shopthie_staff_entry", "select * from public.shopthie_staff_entry()"],
  ["shopthie_wishlist_read", "select public.shopthie_wishlist_read() result"],
  ["shopthie_wishlist_change", "select public.shopthie_wishlist_change($1,$2,$3,$4) result"],
  ["shopthie_catalog_snapshot_v3", "select public.shopthie_catalog_snapshot_v3() result"],
  ["shopthie_catalog_drafts", "select * from public.shopthie_catalog_drafts()"],
  ["shopthie_catalog_draft_access", "select * from public.shopthie_catalog_draft_access()"],
  [
    "shopthie_catalog_draft_save",
    "select public.shopthie_catalog_draft_save($1,$2,$3,$4,$5,$6,$7,$8) result",
  ],
  ["shopthie_catalog_draft_publish", "select public.shopthie_catalog_draft_publish($1,$2) result"],
  ["shopthie_catalog_history", "select public.shopthie_catalog_history($1,$2) result"],
  ["shopthie_featured_collections", "select public.shopthie_featured_collections() result"],
  [
    "shopthie_featured_collections_editor",
    "select public.shopthie_featured_collections_editor() result",
  ],
  [
    "shopthie_featured_collections_save",
    "select public.shopthie_featured_collections_save($1,$2) result",
  ],
  ["shopthie_catalog_editor_v3", "select * from public.shopthie_catalog_editor_v3()"],
  ["shopthie_catalog_set_specs", "select public.shopthie_catalog_set_specs($1,$2,$3) result"],
  ["shopthie_catalog_update", "select public.shopthie_catalog_update($1,$2,$3,$4,$5) result"],
  [
    "shopthie_catalog_set_visibility",
    "select public.shopthie_catalog_set_visibility($1,$2,$3) result",
  ],
]);
let queue: Promise<unknown> = Promise.resolve();
const workspaceRpc = new Map<string, string[]>([
  ["shopthie_work_access", []],
  ["shopthie_inventory_snapshot", []],
  ["shopthie_orders_read", []],
  ["shopthie_fulfillment_read", ["p_session", "p_generation", "p_page", "p_order"]],
  [
    "shopthie_fulfillment_claim",
    [
      "p_session",
      "p_generation",
      "p_task",
      "p_key",
      "p_revision",
      "p_target",
      "p_target_generation",
    ],
  ],
  [
    "shopthie_fulfillment_transition",
    ["p_session", "p_generation", "p_order", "p_task", "p_next", "p_key"],
  ],
  ["shopthie_fulfillment_collect", ["p_session", "p_generation", "p_order", "p_task", "p_key"]],
  ["shopthie_order_return_refund", ["p_session", "p_generation", "p_order", "p_task", "p_key"]],
  [
    "shopthie_order_place",
    ["p_session", "p_key", "p_address", "p_revision", "p_payment", "p_lines"],
  ],
  ["shopthie_order_cancel", ["p_session", "p_id"]],
  ["shopthie_inventory_editor", ["p_session", "p_generation"]],
  ["shopthie_procurement_editor", ["p_session", "p_generation"]],
  [
    "shopthie_supplier_save",
    [
      "p_session",
      "p_generation",
      "p_id",
      "p_revision",
      "p_name",
      "p_contact",
      "p_address",
      "p_archived",
    ],
  ],
  [
    "shopthie_source_save",
    [
      "p_session",
      "p_generation",
      "p_product_id",
      "p_variant_id",
      "p_supplier_id",
      "p_revision",
      "p_supplier_sku",
      "p_cost_minor",
      "p_lead_days",
      "p_minimum",
    ],
  ],
  [
    "shopthie_purchase_order_create",
    ["p_session", "p_generation", "p_supplier_id", "p_reference", "p_lines"],
  ],
  [
    "shopthie_purchase_order_receive",
    ["p_session", "p_generation", "p_po_id", "p_receipt_key", "p_lines"],
  ],
  [
    "shopthie_inventory_adjust",
    ["p_session", "p_generation", "p_id", "p_variant", "p_revision", "p_quantity", "p_reason"],
  ],
  ["shopthie_shift_week", ["p_session", "p_generation", "p_day"]],
  ["shopthie_shift_change", ["p_session", "p_generation", "p_command"]],
  ["shopthie_work_target", ["p_username", "p_reason"]],
  [
    "shopthie_work_change",
    [
      "p_target",
      "p_username",
      "p_scope",
      "p_grant",
      "p_revision",
      "p_status_revision",
      "p_generation",
      "p_reason",
    ],
  ],
  ["shopthie_work_catalog", ["p_session", "p_scope", "p_generation"]],
  [
    "shopthie_work_copy",
    ["p_session", "p_generation", "p_id", "p_revision", "p_name", "p_description"],
  ],
  ["shopthie_work_price", ["p_session", "p_generation", "p_id", "p_revision", "p_price_minor"]],
  ["shopthie_work_publish", ["p_session", "p_generation", "p_id", "p_revision"]],
  ["shopthie_customer_lookup_ready", []],
  ["shopthie_customer_status_ready", []],
  ["shopthie_profile_support_ready", []],
  ["shopthie_staff_management_ready", []],
  ["shopthie_staff_target_lookup", ["p_username", "p_reason"]],
  ["shopthie_staff_role_change", ["p_target", "p_username", "p_role", "p_revision", "p_reason"]],
  ["shopthie_customer_status_read", ["p_target", "p_reason"]],
  ["shopthie_customer_status_change", ["p_target", "p_status", "p_revision", "p_reason"]],
  ["shopthie_profile_support_read", ["p_target", "p_username", "p_reason"]],
  ["shopthie_audit_view_ready", []],
  ["shopthie_customer_lookup", ["p_username", "p_reason"]],
  ["shopthie_audit_events", ["p_before_time", "p_before_id"]],
  ["shopthie_profile_read", []],
  ["shopthie_profile_save", ["p_username", "p_phone", "p_revision"]],
  ["shopthie_addresses_read", []],
  ["shopthie_address_save", ["p_id", "p_address", "p_revision"]],
  ["shopthie_address_delete", ["p_id", "p_revision"]],
  ["shopthie_owner_bootstrap_state", []],
]);
const revoked = new Set<string>();
let staffToolsAvailable = true;
let settingsAvailable = true;
let publicAvailable = true;
let editorAvailable = true;
let featuredAvailable = true;
createServer(async (req, res) => {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const path = req.url?.split("?")[0] ?? "";
  if (path === "/test/ready") return send(200, true);
  if (req.method === "POST" && path === "/test/reset-catalog") {
    const reset = queue.then(() =>
      db.transaction(async (tx) => {
        await tx.exec(`
        truncate shopthie_private.catalog_audit, shopthie_private.catalog_hidden_products, shopthie_private.catalog_spec_omissions;
        truncate shopthie_private.catalog_product_images;
        truncate shopthie_private.catalog_product_entries${workspaceFixture ? ", shopthie_private.catalog_draft_audit" : ""};
        ${
          workspaceFixture
            ? `truncate ${ordersFixture ? "shopthie_private.order_transactions, shopthie_private.order_fulfillment_tasks, shopthie_private.customer_orders, shopthie_private.addresses, shopthie_private.address_books," : ""} shopthie_private.inventory_adjustments, shopthie_private.purchase_order_receipt_lines,
        shopthie_private.purchase_order_receipts, shopthie_private.purchase_order_lines, shopthie_private.purchase_orders,
        shopthie_private.procurement_sources, shopthie_private.procurement_suppliers;`
            : ""
        }
        delete from shopthie_private.catalog_products p where not exists (select 1 from pg_temp.catalog_seed s where s.id = p.id);
        ${wishlistFixture ? "truncate shopthie_private.account_wishlists;" : ""}
        ${workspaceFixture ? "truncate shopthie_private.work_grants,shopthie_private.shifts,shopthie_private.shift_audit;" : ""}
        update shopthie_private.featured_collections set slugs = default, revision = default;
        update shopthie_private.catalog_products p
          set name = s.name, description = s.description, price_minor = s.price_minor, revision = s.revision
          from pg_temp.catalog_seed s where p.id = s.id;
        ${
          ordersFixture
            ? `insert into shopthie_private.address_books values ('${customer}',1);
        insert into shopthie_private.addresses(user_id,recipient,line1,country_code,subdivision_text,locality,postal_code)
        values ('${customer}','Test Buyer','12 Test Lane','US','California','Test City','90001');
        insert into shopthie_private.inventory_adjustments(product_id,variant_id,revision,quantity,reason,actor_id,recorded_at)
        values ('google-pixel-8','google-pixel-8-128gb',1,2,'initial_count','${owner}',now());`
            : ""
        }
      `);
      }),
    );
    queue = reset.catch(() => undefined);
    try {
      await reset;
      publicAvailable = true;
      editorAvailable = true;
      featuredAvailable = true;
      staffToolsAvailable = true;
      settingsAvailable = true;
      revoked.clear();
      return send(200, true);
    } catch {
      return send(500, { message: "TEST: catalog reset failed" });
    }
  }
  if (ordersFixture && req.method === "POST" && path === "/test/order-price") {
    const price = queue.then(() =>
      db.exec(
        "update shopthie_private.catalog_products set price_minor=60123,revision=revision+1 where id='google-pixel-8'",
      ),
    );
    queue = price.catch(() => undefined);
    await price;
    return send(200, true);
  }
  if (req.method === "POST" && ["/test/public/off", "/test/public/on"].includes(path)) {
    publicAvailable = path.endsWith("/on");
    return send(200, publicAvailable);
  }
  if (req.method === "POST" && path === "/test/editor/off") {
    editorAvailable = false;
    return send(200, true);
  }
  if (req.method === "POST" && path === "/test/featured/off") {
    featuredAvailable = false;
    return send(200, true);
  }
  if (workspaceFixture && req.method === "POST" && path === "/test/settings/off") {
    settingsAvailable = false;
    return send(200, true);
  }
  if (workspaceFixture && req.method === "POST" && path === "/test/staff-tools/off") {
    staffToolsAvailable = false;
    return send(200, true);
  }
  if (
    wishlistFixture &&
    req.method === "POST" &&
    ["/test/wishlist/visibility/hide", "/test/wishlist/visibility/restore"].includes(path)
  ) {
    const update = queue.then(() =>
      db.exec(
        path.endsWith("/hide")
          ? "insert into shopthie_private.catalog_hidden_products values ('apple-airpods-max')"
          : "delete from shopthie_private.catalog_hidden_products where product_id='apple-airpods-max'",
      ),
    );
    queue = update.catch(() => undefined);
    try {
      await update;
      return send(200, true);
    } catch {
      return send(500, false);
    }
  }
  if (path.startsWith("/test/session/")) {
    res.end(sessions.find(({ role }) => path === `/test/session/${role}`)?.cookie);
    return;
  }
  const session = sessions.find(
    ({ token }) => !revoked.has(token) && req.headers.authorization === `Bearer ${token}`,
  );
  if (path === "/auth/v1/user")
    return session ? send(200, session.user) : send(401, { message: "TEST: missing session" });
  if (workspaceFixture && req.method === "POST" && path === "/auth/v1/logout" && session) {
    revoked.add(session.token);
    res.writeHead(204).end();
    return;
  }
  const name = path.split("/").at(-1) ?? "";
  const workspaceKeys = workspaceFixture ? workspaceRpc.get(name) : undefined;
  if (
    !settingsAvailable &&
    ["shopthie_profile_read", "shopthie_addresses_read", "shopthie_wishlist_read"].includes(name)
  )
    return send(503, { message: "TEST: private settings unavailable" });
  const sql = workspaceKeys
    ? `select public.${name}(${workspaceKeys.map((_, i) => `$${i + 1}`).join(",")}) result`
    : rpc.get(name);
  if (!path.startsWith("/rest/v1/rpc/") || !sql)
    return send(404, { message: "TEST: unknown endpoint" });
  const isSnapshot =
    name === "shopthie_catalog_snapshot_v3" || name === "shopthie_inventory_snapshot";
  const isFeaturedOrder = name === "shopthie_featured_collections";
  if (name.startsWith("shopthie_featured_collections") && !featuredAvailable)
    return send(503, { message: "TEST: featured provider detail must not render" });
  if (
    [
      "shopthie_catalog_editor_v3",
      "shopthie_inventory_editor",
      "shopthie_procurement_editor",
    ].includes(name) &&
    !editorAvailable
  )
    return send(503, { message: "TEST: private provider detail must not render" });
  if (
    !staffToolsAvailable &&
    ["shopthie_audit_view_ready", "shopthie_customer_lookup_ready"].includes(name)
  )
    return send(503, { message: "TEST: staff tools unavailable" });
  if (isSnapshot || isFeaturedOrder) {
    if (
      req.method !== "GET" ||
      req.headers.authorization ||
      req.headers.cookie ||
      req.headers.apikey !== "sb_publishable_catalog_fixture"
    )
      return send(400, { message: "TEST: expected cookie-free publishable read" });
    if (!publicAvailable) return send(503, { message: "TEST: provider detail must not render" });
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const operation = queue.then(async () => {
    await db.exec("begin");
    try {
      await asActor(db, session ? "authenticated" : "anon", session?.claims);
      const body = raw ? JSON.parse(raw) : {};
      const keys =
        workspaceKeys ??
        (name === "shopthie_catalog_update"
          ? identifier
          : name === "shopthie_catalog_set_visibility"
            ? visibility
            : name === "shopthie_catalog_set_specs"
              ? specifications
              : name === "shopthie_catalog_history"
                ? cursor
                : name === "shopthie_featured_collections_save"
                  ? ["p_revision", "p_slugs"]
                  : name === "shopthie_wishlist_change"
                    ? ["p_session", "p_revision", "p_op", "p_ids"]
                    : name === "shopthie_catalog_draft_save"
                      ? [...identifier, "p_brand", "p_category", "p_demo_stock"]
                      : name === "shopthie_catalog_draft_publish"
                        ? ["p_id", "p_revision"]
                        : []);
      const { rows } = await db.query<{ result: unknown }>(
        sql,
        keys.map((key) => (key === "p_lines" ? JSON.stringify(body[key]) : body[key])),
      );
      await db.exec("commit");
      send(
        200,
        workspaceKeys ||
          keys.length ||
          isSnapshot ||
          isFeaturedOrder ||
          name === "shopthie_featured_collections_editor" ||
          name === "shopthie_wishlist_read"
          ? rows[0].result
          : rows,
      );
    } catch (error) {
      await db.exec("rollback");
      const code = (error as { code?: string }).code;
      send(code === "42501" ? 403 : code === "22023" ? 400 : 500, {
        code,
        message: "TEST database response",
      });
    }
  });
  queue = operation.catch(() => undefined);
  await operation;
}).listen(3132, "127.0.0.1");
