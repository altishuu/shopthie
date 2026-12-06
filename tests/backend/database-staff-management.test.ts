import assert from "node:assert/strict";
import test from "node:test";
import {
  fixture,
  owner,
  target,
  claims,
  ready,
  session,
  factor,
  targetFactor,
  lookup,
  state,
  change,
  bootstrap,
  candidate,
  directory,
} from "./staff-management-fixture.ts";
import { readFile } from "node:fs/promises";

test("capability: current staff.enter and recursive dependencies remain mandatory", async () => {
  const db = await fixture();
  try {
    await db.exec(
      "begin; delete from shopthie_private.app_role_permissions where role_id='owner' and permission_id='staff.enter'; set local role authenticated",
    );
    assert.equal(await ready(db), false);
    await db.exec("rollback");
  } finally {
    await db.close();
  }
});

test("environment: all-role helper, inherited, default ACL and exact config drift fails closed", async () => {
  const db = await fixture();
  try {
    for (const ddl of [
      "grant execute on function shopthie_private.staff_owner_proof(uuid) to anon",
      "create role staff_extra nologin; grant execute on function shopthie_private.staff_modules() to staff_extra",
      "create role staff_extra nologin noinherit; grant authenticated to staff_extra",
      "create role staff_extra nologin; grant pg_read_all_data to staff_extra",
      "grant create on schema shopthie_private to anon",
      "grant update(role_id) on shopthie_private.app_user_roles to authenticated",
      "create role staff_extra nologin; alter default privileges in schema shopthie_private grant execute on functions to staff_extra",
      "alter function shopthie_private.staff_owner_proof(uuid) reset search_path",
      "alter function public.shopthie_staff_target_lookup(text,text) set search_path='public'",
      "alter table shopthie_private.app_user_roles enable trigger a_staff_role_revision",
      "alter table shopthie_private.app_user_roles enable trigger owner_freeze_guard",
      "update shopthie_private.app_role_permissions set role_id='admin' where permission_id='staff.manage'",
    ]) {
      await db.exec(`begin; ${ddl}; savepoint attempted; set local role authenticated`);
      assert.equal(await ready(db), false, ddl);
      await assert.rejects(lookup(db), { code: "42501", message: "staff_management_denied" }, ddl);
      await db.exec("rollback to attempted");
      await db.exec("rollback");
    }
    await db.exec(
      "begin; create role staff_extra nologin; alter default privileges in schema public grant execute on functions to staff_extra; set role authenticated",
    );
    assert.equal(await ready(db), true, "unrelated public-schema function defaults are accepted");
    await db.exec("rollback");
    await db.exec("set role authenticated");
    assert.equal(await ready(db), true);
  } finally {
    await db.close();
  }
});

test("change: Owner-only atomic exact-binding grant, ABA CAS and ineligible-target revocation", async () => {
  const db = await fixture();
  try {
    await db.exec("set role authenticated");
    await assert.rejects(change(db, "customer"), {
      code: "22023",
      message: "staff_management_unchanged",
    });
    for (const [role, revision, username, subject, reason] of [
      ["owner", 0, "Fixture_Target", target, "staff_assignment"],
      ["admin", -1, "Fixture_Target", target, "staff_assignment"],
      ["admin", 0, "Fixture_Target", target, "bad_reason"],
    ] as const)
      await assert.rejects(change(db, role, revision, username, subject, reason), {
        code: "22023",
        message: "staff_management_invalid_input",
      });
    await assert.rejects(change(db, "admin", 0, "fixture_target"), {
      code: "P0001",
      message: "staff_management_conflict",
    });
    await assert.rejects(change(db, "admin", 0, "Fixture_Owner", owner), {
      code: "42501",
      message: "staff_management_denied",
    });
    await db.exec("reset role");
    for (const ddl of [
      `update shopthie_private.app_accounts set status='suspended' where user_id='${target}'`,
      `update auth.users set email_confirmed_at=null where id='${target}'`,
      `update auth.users set banned_until=clock_timestamp()+interval '1 hour' where id='${target}'`,
      `update auth.users set deleted_at=clock_timestamp() where id='${target}'`,
      `delete from auth.mfa_factors where user_id='${target}'`,
      `update auth.mfa_factors set factor_type='phone' where user_id='${target}'`,
    ]) {
      await db.exec(`begin; ${ddl}; savepoint attempted; set local role authenticated`);
      await assert.rejects(change(db), { code: "42501", message: "staff_management_denied" });
      await db.exec("rollback");
    }
    await db.exec("set role authenticated");
    assert.deepEqual(await change(db), {
      subject: target,
      username: "Fixture_Target",
      role: "admin",
      revision: 1,
    });
    await assert.rejects(change(db, "customer", 0), {
      code: "P0001",
      message: "staff_management_conflict",
    });
    await db.exec(
      `reset role; delete from auth.mfa_factors where user_id='${target}'; update shopthie_private.app_accounts set status='suspended' where user_id='${target}'; update auth.users set email_confirmed_at=null,deleted_at=clock_timestamp() where id='${target}'; set role authenticated`,
    );
    assert.deepEqual(await change(db, "customer", 1), {
      subject: target,
      username: "Fixture_Target",
      role: "customer",
      revision: 2,
    });
    await assert.rejects(change(db, "admin", 0), {
      code: "P0001",
      message: "staff_management_conflict",
    });
    await db.exec("reset role");
    assert.equal(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from shopthie_private.audit_events where event_type='staff.role.change'",
        )
      ).rows[0].n,
      2,
    );
  } finally {
    await db.close();
  }
});

test("lookup: exact case-folded username, minimal DTO and mandatory private audit", async () => {
  const db = await fixture();
  try {
    await db.exec("set role authenticated");
    assert.deepEqual(await lookup(db), {
      subject: target,
      username: "Fixture_Target",
      role: "customer",
      revision: 0,
    });
    for (const name of ["missing_name", "Fixture_Owner"])
      assert.equal(await lookup(db, name), null);
    for (const name of [" Fixture_Target", "Fixture_Target ", "ab", "abc%", "a".repeat(33)])
      await assert.rejects(lookup(db, name), {
        code: "22023",
        message: "staff_management_invalid_input",
      });
    await assert.rejects(lookup(db, "Fixture_Target", "made_up"), {
      code: "22023",
      message: "staff_management_invalid_input",
    });
    await db.exec("reset role");
    const events = (
      await db.query<{ target_id: string | null; outcome: string }>(
        "select actor_id,target_id,event_type,reason_category,outcome from shopthie_private.audit_events where event_type='staff.target.lookup' order by target_id nulls last",
      )
    ).rows;
    assert.equal(events.length, 3);
    assert.deepEqual(events[0], {
      actor_id: owner,
      target_id: target,
      event_type: "staff.target.lookup",
      reason_category: "staff_assignment",
      outcome: "found",
    });
    assert.ok(events.slice(1).every((e) => e.target_id === null && e.outcome === "not_found"));
    for (const fault of [
      "return null;",
      "new.id=gen_random_uuid(); return new;",
      "new.created_at=clock_timestamp()+interval '1 hour'; return new;",
      "new.target_id=null; return new;",
      "raise exception 'fixture_audit_failure';",
      `delete from auth.mfa_factors where id='${factor}'; return new;`,
      "update shopthie_private.profiles set username='Renamed_Target' where username='Fixture_Target'; return new;",
    ]) {
      await db.exec(
        `begin; create function public.staff_fixture_fault() returns trigger language plpgsql as $$begin ${fault} end$$; create trigger staff_fixture_fault before insert on shopthie_private.audit_events for each row execute function public.staff_fixture_fault();`,
      );
      const before = await state(db);
      await db.exec("savepoint attempted; set local role authenticated");
      await assert.rejects(lookup(db), { code: "42501", message: "staff_management_denied" });
      await db.exec("rollback to attempted");
      assert.deepEqual(await state(db), before);
      await db.exec("rollback");
    }
    for (const isolation of ["repeatable read", "serializable"]) {
      await db.exec(`begin isolation level ${isolation}; set local role authenticated`);
      await assert.rejects(lookup(db), { code: "42501", message: "staff_management_denied" });
      await db.exec("rollback");
    }
  } finally {
    await db.close();
  }
});

test("readiness: current native Owner proof independent of optional bootstrap", async () => {
  const db = await fixture();
  try {
    await db.exec("set role authenticated");
    assert.equal(await ready(db), true);
    await db.exec(
      "reset role; update shopthie_private.app_modules set enabled=false where id='owner_setup'; set role authenticated",
    );
    assert.equal(await ready(db), true);
    for (const patch of [
      { sub: target },
      { aal: "aal1" },
      { exp: 0 },
      { exp: "9999999999" },
      { session_id: target },
      { amr: null },
      { amr: [] },
      { amr: [{ method: "totp", timestamp: 9999999999 }] },
    ]) {
      await claims(db, patch);
      assert.equal(await ready(db), false, JSON.stringify(patch));
    }
    await claims(db);
    await db.exec("reset role");
    for (const ddl of [
      `update auth.users set email_confirmed_at=null where id='${owner}'`,
      `update auth.users set deleted_at=clock_timestamp() where id='${owner}'`,
      `update auth.users set banned_until=clock_timestamp()+interval '1 hour' where id='${owner}'`,
      `update auth.sessions set aal='aal1' where id='${session}'`,
      `update auth.sessions set factor_id='${target}' where id='${session}'`,
      `update auth.mfa_factors set status='unverified' where id='${factor}'`,
      `update shopthie_private.app_modules set enabled=false where id='staff'`,
    ]) {
      await db.exec(`begin; ${ddl}; set local role authenticated`);
      assert.equal(await ready(db), false, ddl);
      await db.exec("rollback");
    }
    for (const isolation of ["repeatable read", "serializable"]) {
      await db.exec(`begin isolation level ${isolation}; set local role authenticated`);
      assert.equal(await ready(db), false);
      await db.exec("rollback");
    }
    for (const zone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
      await db.query("select set_config('TimeZone',$1,false)", [zone]);
      assert.equal(await ready(db), true);
      await db.exec(
        `begin; update auth.sessions set refreshed_at=(clock_timestamp() at time zone 'UTC')+interval '1 hour';`,
      );
      assert.equal(await ready(db), false);
      await db.exec("rollback");
    }
  } finally {
    await db.close();
  }
});

test("rollback: audit suppression, deletion, rewrites and target/proof changes erase transition", async () => {
  const db = await fixture();
  try {
    const faults: [string, string, string][] = [
      ["audit", "before", "return null;"],
      [
        "audit",
        "before",
        "raise exception using errcode='22023', message='fixture_internal_audit_error';",
      ],
      ["audit", "before", "new.outcome='customer'; return new;"],
      ["audit", "before", "new.actor_id=null; return new;"],
      ["audit", "after", "delete from shopthie_private.audit_events where id=new.id; return new;"],
      ["audit", "after", `delete from auth.mfa_factors where id='${targetFactor}'; return new;`],
      [
        "audit",
        "after",
        `update auth.users set banned_until=clock_timestamp()+interval '1 hour' where id='${target}'; return new;`,
      ],
      [
        "audit",
        "after",
        `update auth.sessions set factor_id=null where id='${session}'; return new;`,
      ],
      [
        "audit",
        "after",
        `update shopthie_private.profiles set username='Changed_Target' where user_id='${target}'; return new;`,
      ],
      [
        "audit",
        "after",
        `update shopthie_private.app_user_roles set role_id='customer' where user_id='${target}'; return new;`,
      ],
      [
        "audit",
        "after",
        "update shopthie_private.app_modules set enabled=false where id='staff'; return new;",
      ],
      ["role", "before", "new.role_id='customer'; return new;"],
      ["role", "before", "new.role_revision=11; return new;"],
      ["role", "before", `new.user_id='${owner}'; return new;`],
    ];
    for (const [table, timing, body] of faults) {
      const relation = table === "audit" ? "audit_events" : "app_user_roles";
      await db.exec(
        `begin; create function public.staff_fault() returns trigger language plpgsql as $$begin ${body} end$$; create trigger z_staff_fault ${timing} ${table === "audit" ? "insert" : "update"} on shopthie_private.${relation} for each row execute function public.staff_fault();`,
      );
      const before = await state(db);
      await db.exec("savepoint attempted; set local role authenticated");
      await assert.rejects(change(db), { code: "42501", message: "staff_management_denied" }, body);
      await db.exec("rollback to attempted");
      assert.deepEqual(await state(db), before, body);
      await db.exec("rollback");
    }
  } finally {
    await db.close();
  }
});

test("install permits only the non-inheriting authenticator switch to authenticated", async () => {
  const db = await fixture({ install: false });
  try {
    await db.exec(
      "create role authenticator login noinherit; grant authenticated to authenticator with inherit false",
    );
    await db.exec(await readFile(new URL(candidate, directory), "utf8"));
    await db.exec("begin; set local role authenticator");
    const hasAccess = await db.query<{ allowed: boolean }>(
      "select has_function_privilege(current_user, 'public.shopthie_staff_management_ready()', 'EXECUTE') allowed",
    );
    assert.equal(hasAccess.rows[0].allowed, false);
    await db.exec("rollback");
    await db.exec("begin; set local role authenticated");
    assert.equal(await ready(db), true);
    await db.exec("rollback");

    const drift = [
      "alter role authenticator inherit",
      "grant authenticated to authenticator with inherit true",
      "grant authenticated to authenticator with set false",
      "grant authenticated to authenticator with admin true",
      "create role fixture_extra noinherit; grant authenticated to fixture_extra with inherit false",
      "create role fixture_extra noinherit; grant authenticator to fixture_extra with inherit false",
      "grant execute on function public.shopthie_staff_management_ready() to authenticator",
    ];
    for (const sql of drift) {
      await db.exec(`begin; ${sql}; set local role authenticated`);
      assert.equal(await ready(db), false, sql);
      await db.exec("rollback");
    }
  } finally {
    await db.close();
  }
});

test("install: zero Owners and later actual synthetic bootstrap; previous bodies and marker immutable", async () => {
  const db = await fixture({ install: false, zero: true });
  try {
    const bodies = () =>
      db.query<{ oid: number; body: string }>(
        "select p.oid,pg_get_functiondef(p.oid) body from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','shopthie_private') order by p.oid",
      );
    const before = (await bodies()).rows;
    const marker = (
      await db.query(
        "select oid,relfilenode from pg_class where oid='shopthie_private.owner_freeze_cutover'::regclass",
      )
    ).rows;
    await db.exec(await readFile(new URL(candidate, directory), "utf8"));
    const after = (await bodies()).rows;
    assert.deepEqual(
      after.filter((r) => before.some((b) => b.oid === r.oid)),
      before,
    );
    assert.deepEqual(
      (
        await db.query(
          "select oid,relfilenode from pg_class where oid='shopthie_private.owner_freeze_cutover'::regclass",
        )
      ).rows,
      marker,
    );
    assert.equal(await ready(db), false);
    await bootstrap(db);
    assert.equal(await ready(db), true);
    assert.equal(
      (
        await db.query<{ n: number }>(
          "select role_revision n from shopthie_private.app_user_roles where user_id=$1",
          [owner],
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      db.exec(
        `update shopthie_private.app_user_roles set role_id='admin' where user_id='${owner}'`,
      ),
      /owner_frozen/,
    );
    assert.deepEqual(
      (
        await db.query(
          "select tgenabled from pg_trigger where tgname like 'owner_freeze%' order by tgrelid,tgname",
        )
      ).rows,
      Array(4).fill({ tgenabled: "A" }),
    );
  } finally {
    await db.close();
  }
});

test("install ACL: unsafe defaults reject atomically with unchanged prior data", async () => {
  const db = await fixture({ install: false });
  try {
    await db.exec(
      "create role extra_staff nologin; alter default privileges in schema shopthie_private grant execute on functions to extra_staff",
    );
    const before = (
      await db.query(
        "select user_id,role_id,assigned_at from shopthie_private.app_user_roles order by user_id",
      )
    ).rows;
    await assert.rejects(
      db.exec(await readFile(new URL(candidate, directory), "utf8")),
      /staff_management_denied/,
    );
    await db.exec("rollback");
    assert.deepEqual(
      (
        await db.query(
          "select user_id,role_id,assigned_at from shopthie_private.app_user_roles order by user_id",
        )
      ).rows,
      before,
    );
    assert.equal(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from pg_attribute where attrelid='shopthie_private.app_user_roles'::regclass and attname='role_revision' and not attisdropped",
        )
      ).rows[0].n,
      0,
    );
    assert.equal(
      (
        await db.query<{ enabled: boolean }>(
          "select enabled from shopthie_private.app_modules where id='staff'",
        )
      ).rows[0].enabled,
      false,
    );
  } finally {
    await db.close();
  }
});

test("first Owner designation also rejects a SET-only path to the marker owner", async () => {
  const db = await fixture({ install: false, zero: true });
  try {
    await db.exec(`create role fixture_cli_login login noinherit;
      grant postgres to fixture_cli_login with admin false, inherit false, set true;`);
    await assert.rejects(bootstrap(db), { code: "42501", message: "owner_bootstrap_unsafe_role" });
    const owners = await db.query<{ count: number }>(
      "select count(*)::integer as count from shopthie_private.app_user_roles where role_id='owner'",
    );
    assert.equal(owners.rows[0].count, 0);
    await db.exec("revoke postgres from fixture_cli_login");
    await bootstrap(db);
    const after = await db.query<{ count: number }>(
      "select count(*)::integer as count from shopthie_private.app_user_roles where role_id='owner'",
    );
    assert.equal(after.rows[0].count, 1);
  } finally {
    await db.close();
  }
});

test("install: hosted managed-role SET edges reject atomically", async () => {
  const db = await fixture({ install: false });
  try {
    const edges = [
      ["storage_admin", "authenticator"],
      ["realtime_admin", "anon"],
      ["realtime_admin", "authenticated"],
      ["realtime_admin", "service_role"],
      ["supabase_cli_login", "postgres"],
    ] as const;
    await db.exec(`create role authenticator login noinherit;
      alter role service_role noinherit;
      create role storage_admin login noinherit createrole;
      create role realtime_admin nologin noinherit;
      create role supabase_cli_login login noinherit;
      grant authenticated to authenticator with admin false, inherit false, set true;`);
    const migration = await readFile(new URL(candidate, directory), "utf8");
    for (const selection of [[edges[0]], edges.slice(1, 4), [edges[4]], edges]) {
      for (const [member, parent] of selection)
        await db.exec(`grant ${parent} to ${member} with admin false, inherit false, set true`);
      const before = await db.query(
        "select user_id,role_id,assigned_at from shopthie_private.app_user_roles order by user_id",
      );
      await assert.rejects(db.exec(migration), /staff_management_denied/);
      await db.exec("rollback");
      assert.deepEqual(
        (
          await db.query(
            "select user_id,role_id,assigned_at from shopthie_private.app_user_roles order by user_id",
          )
        ).rows,
        before.rows,
        JSON.stringify(selection),
      );
      for (const [member, parent] of selection) {
        await db.exec(`revoke ${parent} from ${member}`);
      }
      const catalog = await db.query<{ enabled: boolean; rpc: boolean; revision: boolean }>(
        `select (select enabled from shopthie_private.app_modules where id='staff') as enabled,
          to_regprocedure('public.shopthie_staff_management_ready()') is not null as rpc,
          exists(select 1 from pg_attribute where attrelid='shopthie_private.app_user_roles'::regclass
            and attname='role_revision' and not attisdropped) as revision`,
      );
      assert.deepEqual(catalog.rows, [{ enabled: false, rpc: false, revision: false }]);
    }
    // Positive control: the same fixture installs once the extra edges are absent.
    await db.exec(migration);
    assert.equal(await ready(db), true);
  } finally {
    await db.close();
  }
});

test("ACL/parity: only authenticated RPCs, unchanged permissions and disabled support", async () => {
  const db = await fixture();
  try {
    for (const role of ["anon", "service_role"]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(ready(db), /permission denied/);
      await assert.rejects(lookup(db), /permission denied/);
      await assert.rejects(change(db), /permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role authenticated");
    for (const sql of [
      "select shopthie_private.staff_owner_proof(auth.uid())",
      "select shopthie_private.staff_assert_environment()",
      "select * from shopthie_private.app_user_roles",
      "delete from shopthie_private.app_user_roles",
    ])
      await assert.rejects(db.exec(sql), /permission denied/);
    await db.exec("reset role");
    const { backendModuleDependencies, resolveBackendModules } =
      await import("../../src/modules/registry.ts");
    const { permissionDefinitions, rolePermissions } =
      await import("../../src/modules/access/permissions.ts");
    const enabled = resolveBackendModules([
      "profiles",
      "geography",
      "addresses",
      "customer_lookup",
      "customer_status",
      "audit_view",
      "profile_support",
      "owner_setup",
      "staff",
    ]);
    assert.deepEqual(
      (await db.query("select id,enabled from shopthie_private.app_modules order by id")).rows,
      Object.keys(backendModuleDependencies)
        .sort()
        .map((id) => ({ id, enabled: enabled.includes(id as (typeof enabled)[number]) })),
    );
    assert.deepEqual(
      (await db.query("select id,module_id from shopthie_private.app_permissions order by id"))
        .rows,
      Object.entries(permissionDefinitions)
        .map(([id, p]) => ({ id, module_id: p.module }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    );
    assert.deepEqual(
      (
        await db.query(
          "select role_id,permission_id from shopthie_private.app_role_permissions order by role_id,permission_id",
        )
      ).rows,
      Object.entries(rolePermissions)
        .flatMap(([role_id, ps]) => ps.map((permission_id) => ({ role_id, permission_id })))
        .sort(
          (a, b) =>
            a.role_id.localeCompare(b.role_id) || a.permission_id.localeCompare(b.permission_id),
        ),
    );
  } finally {
    await db.close();
  }
});

test("revision limits: INSERT zero only, immutable ID under replica, overflow and assigned_at", async () => {
  const db = await fixture();
  try {
    const original = (
      await db.query("select assigned_at from shopthie_private.app_user_roles where user_id=$1", [
        target,
      ])
    ).rows;
    await db.exec(
      `update shopthie_private.app_user_roles set assigned_at=clock_timestamp()+interval '1 day' where user_id='${target}'`,
    );
    assert.deepEqual(
      (
        await db.query("select assigned_at from shopthie_private.app_user_roles where user_id=$1", [
          target,
        ])
      ).rows,
      original,
    );
    await db.exec(
      `begin; delete from shopthie_private.app_user_roles where user_id='${target}'; savepoint attempted`,
    );
    await assert.rejects(
      db.exec(
        `insert into shopthie_private.app_user_roles(user_id,role_id,role_revision) values ('${target}','customer',1)`,
      ),
      /staff_management_denied/,
    );
    await db.exec("rollback to attempted");
    await db.exec(
      `insert into shopthie_private.app_user_roles(user_id,role_id) values ('${target}','customer'); rollback`,
    );
    await db.exec(
      `begin; alter table shopthie_private.app_user_roles disable trigger a_staff_role_revision; update shopthie_private.app_user_roles set role_revision=2147483647 where user_id='${target}'; alter table shopthie_private.app_user_roles enable always trigger a_staff_role_revision; savepoint attempted; set local role authenticated`,
    );
    await assert.rejects(change(db, "admin", 2147483647), {
      code: "P0001",
      message: "staff_management_conflict",
    });
    await db.exec("rollback to attempted; savepoint overflow");
    await assert.rejects(
      db.exec(
        `update shopthie_private.app_user_roles set role_id='admin' where user_id='${target}'`,
      ),
      /staff_management_conflict/,
    );
    await db.exec(
      "rollback to overflow; set local session_replication_role=replica; savepoint rebind",
    );
    await assert.rejects(
      db.exec(
        `update shopthie_private.app_user_roles set user_id='${owner}' where user_id='${target}'`,
      ),
      /staff_management_denied/,
    );
    await db.exec("rollback");
  } finally {
    await db.close();
  }
});

test("revision: initial zero, immutable binding and genuine transition counter", async () => {
  const db = await fixture();
  try {
    assert.deepEqual(
      (
        await db.query(
          "select role_revision from shopthie_private.app_user_roles where user_id=$1",
          [target],
        )
      ).rows,
      [{ role_revision: 0 }],
    );
    await db.query("update shopthie_private.app_user_roles set role_id='admin' where user_id=$1", [
      target,
    ]);
    assert.deepEqual(
      (
        await db.query(
          "select role_revision from shopthie_private.app_user_roles where user_id=$1",
          [target],
        )
      ).rows,
      [{ role_revision: 1 }],
    );
    await db.query("update shopthie_private.app_user_roles set role_id='admin' where user_id=$1", [
      target,
    ]);
    assert.deepEqual(
      (
        await db.query(
          "select role_revision from shopthie_private.app_user_roles where user_id=$1",
          [target],
        )
      ).rows,
      [{ role_revision: 1 }],
    );
    await assert.rejects(
      db.query("update shopthie_private.app_user_roles set role_revision=7 where user_id=$1", [
        target,
      ]),
      /staff_management_denied/,
    );
    await assert.rejects(
      db.query("update shopthie_private.app_user_roles set user_id=$1 where user_id=$2", [
        owner,
        target,
      ]),
      /staff_management_denied/,
    );
  } finally {
    await db.close();
  }
});
