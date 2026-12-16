import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import {
  bootstrap,
  candidate,
  claims,
  directory,
  fixture,
  session,
  target,
  targetFactor,
  type DB,
} from "./staff-management-fixture.ts";

const sid = "00000000-0000-4000-8000-000000000022";
async function value<T = unknown>(db: DB, sql: string, args: unknown[] = []) {
  return (await db.query<{ r: T }>(`select ${sql} r`, args)).rows[0].r;
}
const grant = (db: DB, enable = true, generation = 0) =>
  value(
    db,
    "public.shopthie_work_change($1,'Fixture_Target','employment',$2,0,0,$3,'staff_assignment')",
    [target, enable, generation],
  );
async function database(t: test.TestContext) {
  const db = await fixture({ zero: true });
  t.after(() => db.close());
  for (const file of (await readdir(directory))
    .filter((n) => n > candidate && /^\d+_.+\.sql$/.test(n))
    .sort())
    await db.exec(await readFile(new URL(file, directory), "utf8"));
  await bootstrap(db);
  await db.exec(
    `insert into auth.sessions(id,user_id,factor_id,aal,created_at) values ('${sid}','${target}','${targetFactor}','aal2',now()-interval '1 hour');set role authenticated`,
  );
  assert.equal(await grant(db), 1);
  return db;
}
const staff = (db: DB) => claims(db, { sub: target, session_id: sid });
const write = async (
  db: DB,
  command: Record<string, unknown>,
  actor = session,
  generation = actor === session ? 0 : 1,
) => {
  let payload = command;
  if (command.op === "correct" && !("employee" in command)) {
    await db.exec("reset role");
    const row = (
      await db.query<{ employee: string; username: string; generation: number }>(
        "select employee,username,generation from shopthie_private.shifts where id=$1",
        [command.id],
      )
    ).rows[0];
    await db.exec("set role authenticated");
    if (row) payload = { ...command, ...row };
  }
  return value(db, "public.shopthie_shift_change($1,$2,$3)", [
    actor,
    generation,
    JSON.stringify(
      "op" in payload && payload.op === "create"
        ? { request: crypto.randomUUID(), ...payload }
        : payload,
    ),
  ]);
};
const read = (
  db: DB,
  actor = session,
  generation = actor === session ? 0 : 1,
  day = "2031-01-01",
) =>
  value<{
    people: unknown[];
    shifts: {
      id: string;
      revision: number;
      tasks: unknown[];
      clock_in: string | null;
      clock_out: string | null;
      cancelled: boolean;
    }[];
  }>(db, "public.shopthie_shift_week($1,$2,$3)", [actor, generation, day]);
const create = {
  op: "create",
  employee: target,
  username: "Fixture_Target",
  generation: 1,
  start: "2031-01-01T22:00Z",
  end: "2031-01-02T06:00Z",
};

test("Owner schedules overnight; employee sees just their assignment on the following day", async (t) => {
  const db = await database(t);
  assert.equal(await write(db, create), "saved");
  const admin = await read(db);
  assert.deepEqual(admin.people, [{ employee: target, username: "Fixture_Target", generation: 1 }]);
  assert.equal(admin.shifts.length, 1);
  await staff(db);
  const own = await read(db, sid, 1, "2031-01-02");
  assert.deepEqual(own.people, []);
  assert.equal(own.shifts[0].id, admin.shifts[0].id);
  assert.equal("employee" in own.shifts[0], false);
});
const minute = (n: number) => new Date(Date.now() + n * 60000).toISOString().slice(0, 16) + "Z";
const today = () => minute(-60).slice(0, 10);
const denied = { code: "42501" };
const admin = "00000000-0000-4000-8000-000000000030";
const adminSession = "00000000-0000-4000-8000-000000000031";
async function second(db: DB) {
  await db.exec(`reset role;insert into auth.users(id,email_confirmed_at) values ('${admin}',now());
 insert into auth.mfa_factors(id,user_id,status) values ('${admin}','${admin}','verified');
 insert into auth.sessions(id,user_id,factor_id,aal,created_at) values ('${adminSession}','${admin}','${admin}','aal2',now()-interval '1 hour');
 insert into shopthie_private.profiles(user_id,username) values ('${admin}','Scheduler'); set role authenticated`);
}
const asAdmin = (db: DB) => claims(db, { sub: admin, session_id: adminSession });
const delegate = (db: DB, scope: string, enabled = true, gen = 0) =>
  value(db, "public.shopthie_work_change($1,'Scheduler',$2,$3,1,0,$4,'staff_assignment')", [
    admin,
    scope,
    enabled,
    gen,
  ]);
test("only a scheduling Admin can manage, even without product_catalog; reissue retires pending writes", async (t) => {
  const db = await database(t);
  await second(db);
  await value(
    db,
    "public.shopthie_staff_role_change($1,'Scheduler','admin',0,'staff_assignment')",
    [admin],
  );
  await delegate(db, "pricing");
  await asAdmin(db);
  await assert.rejects(read(db, adminSession), denied);
  await claims(db);
  await delegate(db, "scheduling");
  await asAdmin(db);
  assert.deepEqual(await value(db, "public.shopthie_work_access()->'grants'"), { scheduling: 1 });
  assert.equal(await write(db, create, adminSession), "saved");
  const { id } = (await read(db, adminSession)).shifts[0];
  await assert.rejects(write(db, { op: "in", id, revision: 1 }, adminSession), denied);
  await assert.rejects(
    value(db, "public.shopthie_work_catalog($1,'pricing',1)", [adminSession]),
    denied,
  );
  await claims(db);
  await delegate(db, "scheduling", false, 1);
  await delegate(db, "scheduling", true, 2);
  await asAdmin(db);
  await assert.rejects(write(db, { op: "cancel", id, revision: 1 }, adminSession), denied);
  assert.equal(await write(db, { op: "cancel", id, revision: 1 }, adminSession, 3), "saved");
});
test("promotion and a scheduling grant cannot authorize self-correction of former staff shifts", async (t) => {
  const db = await database(t);
  await second(db);
  await value(
    db,
    "public.shopthie_work_change($1,'Scheduler','employment',true,0,0,0,'staff_assignment')",
    [admin],
  );
  const start = minute(-60);
  assert.equal(
    await write(db, { ...create, employee: admin, username: "Scheduler", start, end: minute(60) }),
    "saved",
  );
  const { id } = (await read(db, session, 0, today())).shifts[0];
  await value(
    db,
    "public.shopthie_staff_role_change($1,'Scheduler','admin',0,'staff_assignment')",
    [admin],
  );
  await delegate(db, "scheduling");
  await asAdmin(db);
  const command = { op: "correct", id, revision: 1, start, end: minute(-1), reason: "wrong_time" };
  let seed = 170604;
  for (let i = 0; i < 12; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    assert.equal(
      await write(db, { ...command, start: minute(-2 - (seed % 55)) }, adminSession),
      "stale",
    );
  }
  assert.equal(await write(db, { op: "cancel", id, revision: 1 }, adminSession), "stale");
  assert.deepEqual((await read(db, adminSession, 1, today())).shifts, []);
  await claims(db);
  assert.equal(await write(db, command), "saved");
});
test("removing a staff account keeps historical attendance available for audited correction only", async (t) => {
  const db = await database(t);
  const start = minute(-60);
  assert.equal(await write(db, { ...create, start, end: minute(60) }), "saved");
  const { id } = (await read(db, session, 0, today())).shifts[0];
  await db.exec(`reset role;delete from auth.users where id='${target}';set role authenticated`);
  assert.deepEqual((await read(db)).people, []);
  assert.equal(await write(db, { op: "assign", id, revision: 1, title: "New work" }), "stale");
  assert.equal(
    await write(db, {
      op: "correct",
      id,
      revision: 1,
      start,
      end: minute(-1),
      reason: "missed_punch",
    }),
    "saved",
  );
  await staff(db);
  await assert.rejects(read(db, sid), denied);
});
test("correction rejects a renamed active target until the displayed identity is reconfirmed", async (t) => {
  const db = await database(t);
  const start = minute(-60);
  await write(db, { ...create, start, end: minute(60) });
  const { id } = (await read(db, session, 0, today())).shifts[0];
  const stale = {
    op: "correct",
    id,
    revision: 1,
    employee: target,
    username: "Fixture_Target",
    generation: 1,
    start: minute(-50),
    end: minute(-1),
    reason: "wrong_time",
  };
  await db.exec(
    `reset role;
     update shopthie_private.profiles set username='Renamed_Target' where user_id='${target}';
     insert into auth.users(id,email_confirmed_at) values ('00000000-0000-4000-8000-000000000099',now());
     insert into auth.mfa_factors(id,user_id,status) values ('00000000-0000-4000-8000-000000000098','00000000-0000-4000-8000-000000000099','verified');
     insert into shopthie_private.profiles(user_id,username) values ('00000000-0000-4000-8000-000000000099','Fixture_Target');
     set role authenticated`,
  );
  assert.equal(
    await value(
      db,
      "public.shopthie_work_change($1,'Fixture_Target','employment',true,0,0,0,'staff_assignment')",
      ["00000000-0000-4000-8000-000000000099"],
    ),
    1,
  );
  assert.equal(await write(db, stale), "stale");
  await db.exec("reset role");
  assert.equal(await value(db, "(select count(*)::int from shopthie_private.shift_audit)"), 1);
  await db.exec("set role authenticated");
  assert.equal(await write(db, { ...stale, username: "Renamed_Target" }), "saved");
  await db.exec("reset role");
  const audit = await db.query<{ username: string }>(
    "select snapshot->>'username' username from shopthie_private.shift_audit order by revision desc limit 1",
  );
  assert.equal(audit.rows[0].username, "Renamed_Target");
});
test("replaying the original create after cancellation cannot resurrect a shift", async (t) => {
  const db = await database(t);
  const request = { ...create, request: crypto.randomUUID() };
  assert.equal(await write(db, request), "saved");
  const { id } = (await read(db)).shifts[0];
  assert.equal(await write(db, { op: "cancel", id, revision: 1 }), "saved");
  assert.equal(await write(db, request), "stale");
  assert.equal((await read(db)).shifts.length, 1);
});
test("edit, cancel and overlapping intervals with touching edges (seed 170601)", async (t) => {
  const db = await database(t);
  await write(db, create);
  const { id } = (await read(db)).shifts[0];
  assert.equal(
    await write(db, { op: "edit", id, revision: 1, start: create.start, end: "2031-01-02T05:00Z" }),
    "saved",
  );
  assert.equal(await write(db, { op: "cancel", id, revision: 1 }), "stale");
  let seed = 170601;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const iso = (n: number) =>
    new Date(Date.parse(create.start) + n * 60000).toISOString().slice(0, 16) + "Z";
  for (let i = 0; i < 30; i++) {
    const start = (next() % 600) - 120,
      end = start + 1 + (next() % 300);
    const overlap = start < 420 && end > 0;
    const command = { ...create, start: iso(start), end: iso(end) };
    await db.exec("begin");
    assert.equal(await write(db, command), overlap ? "overlap" : "saved", JSON.stringify(command));
    await db.exec("rollback");
  }
  assert.equal(await write(db, { ...create, start: iso(420), end: iso(450) }), "saved");
  assert.equal(
    await write(db, { op: "edit", id, revision: 2, start: create.start, end: create.end }),
    "overlap",
  );
  assert.equal(await write(db, { op: "cancel", id, revision: 2 }), "saved");
  assert.equal(await write(db, { op: "assign", id, revision: 3, title: "Tidy" }), "closed");
  assert.equal((await read(db)).shifts[0].cancelled, true);
});
test("server punches, task ownership, correction audit and stale versions", async (t) => {
  const db = await database(t);
  const start = minute(-60),
    end = minute(60);
  await write(db, { ...create, start, end });
  const { id } = (await read(db, session, 0, today())).shifts[0];
  const assign = { op: "assign", id, revision: 1, title: "Check stock" };
  assert.equal(await write(db, assign), "saved");
  assert.equal(await write(db, { ...assign, revision: 2, title: " check   STOCK " }), "duplicate");
  await staff(db);
  await assert.rejects(write(db, assign, sid), denied);
  await assert.rejects(write(db, { op: "correct", id, revision: 2 }, sid), denied);
  const punch = { op: "in", id, revision: 2 };
  assert.equal(await write(db, { ...punch, clock_in: start }, sid), "invalid");
  const before = Date.now();
  assert.equal(await write(db, punch, sid), "saved");
  assert.equal(await write(db, punch, sid), "stale");
  assert.equal(await write(db, { ...punch, revision: 3 }, sid), "closed");
  const state = (await read(db, sid, 1, today())).shifts[0];
  assert.ok(Date.parse(state.clock_in!) >= before && Date.parse(state.clock_in!) <= Date.now());
  const complete = { op: "complete", id, revision: 3, task: 0 };
  assert.equal(await write(db, complete, sid), "saved");
  assert.equal(await write(db, { ...complete, revision: 4 }, sid), "closed");
  assert.equal(await write(db, { op: "out", id, revision: 4 }, sid), "saved");
  await claims(db);
  assert.equal(await write(db, { op: "cancel", id, revision: 5 }), "closed");
  const correction = {
    op: "correct",
    id,
    revision: 5,
    start: minute(-55),
    end: minute(-5),
    reason: "missed_punch",
  };
  assert.equal(await write(db, { ...correction, end: minute(5) }), "invalid");
  assert.equal(await write(db, { ...correction, reason: "" }), "invalid");
  assert.equal(await write(db, correction), "saved");
  await db.exec("reset role");
  const history = await db.query<Record<string, string>>(
    `select operation,reason,snapshot->>'clock_in' as punch,actor from shopthie_private.shift_audit order by revision`,
  );
  assert.deepEqual(
    history.rows.map((r) => r.operation),
    ["create", "assign", "in", "complete", "out", "correct"],
  );
  assert.equal(history.rows[2].actor, target);
  assert.equal(history.rows[2].punch, state.clock_in);
  assert.equal(history.rows[5].reason, "missed_punch");
  assert.equal(Date.parse(String(history.rows[5].punch)), Date.parse(correction.start));
});
test("cross-employee denial, stale forms, open attendance across revocation, correction after reissue", async (t) => {
  const db = await database(t);
  await second(db);
  await value(
    db,
    "public.shopthie_work_change($1,'Scheduler','employment',true,0,0,0,'staff_assignment')",
    [admin],
  );
  const start = minute(-60),
    end = minute(60);
  await write(db, { ...create, start, end });
  const { id } = (await read(db, session, 0, today())).shifts[0];
  const punch = { op: "in", id, revision: 1 };
  await asAdmin(db);
  assert.deepEqual((await read(db, adminSession, 1, today())).shifts, []);
  assert.equal(await write(db, punch, adminSession), "stale");
  assert.equal(
    await write(db, { op: "complete", id, task: 0, revision: 1 }, adminSession),
    "stale",
  );
  await staff(db);
  await assert.rejects(read(db, session), denied);
  await claims(db, { sub: target, session_id: sid, aal: "aal1" });
  await assert.rejects(read(db, sid), denied);
  await staff(db);
  assert.equal(await write(db, punch, sid), "saved");
  await claims(db);
  await grant(db, false, 1);
  await staff(db);
  await assert.rejects(read(db, sid), denied);
  await claims(db);
  await grant(db, true, 2);
  await staff(db);
  await assert.rejects(write(db, { op: "out", id, revision: 2 }, sid), denied);
  assert.deepEqual((await read(db, sid, 3, today())).shifts, []);
  await claims(db);
  assert.equal(await write(db, create), "stale");
  assert.equal(
    await write(db, { ...create, generation: 3, start: minute(-180), end: start }),
    "saved",
  );
  const earlier = (await read(db, session, 0, minute(-180).slice(0, 10))).shifts[0].id;
  const fix = {
    op: "correct",
    id: earlier,
    revision: 1,
    start: minute(-170),
    end: minute(1),
    reason: "wrong_time",
  };
  assert.equal(await write(db, { ...fix, end: minute(-5) }), "saved");
  assert.equal(
    await write(db, { ...fix, id, revision: 2, start: minute(-10), end: minute(-1) }),
    "attendance_overlap",
  );
  assert.equal(
    await write(db, { ...fix, id, revision: 2, start: minute(-5), end: minute(-1) }),
    "saved",
  );
});
test("an earlier open punch blocks clock-in until corrected, even after the shift ends", async (t) => {
  const db = await database(t);
  const start = minute(-30);
  await write(db, { ...create, start: minute(-180), end: start });
  await write(db, { ...create, start, end: minute(30) });
  const [earlier, now] = (await read(db, session, 0, minute(-180).slice(0, 10))).shifts;
  // Simulate a forgotten prior punch without altering the clock or production code.
  await db.exec(
    `reset role; update shopthie_private.shifts set clock_in=starts_at where id='${earlier.id}'; set role authenticated`,
  );
  await staff(db);
  const punch = { op: "in", id: now.id, revision: 1 };
  assert.equal(await write(db, punch, sid), "attendance_overlap");
  assert.equal((await read(db, sid, 1, "2033-01-01")).shifts[0].id, earlier.id);
  await claims(db);
  assert.equal(
    await write(db, {
      op: "correct",
      id: earlier.id,
      revision: 1,
      start: minute(-170),
      end: start,
      reason: "missed_punch",
    }),
    "saved",
  );
  await staff(db);
  assert.equal(await write(db, punch, sid), "saved");
});
test("malformed dates, oversized and blank tasks, wrong windows, exact privileges, rollback and suppressed audit", async (t) => {
  const db = await database(t);
  for (const start of [
    "2031-01-01T24:00Z",
    "2031-02-29T12:00Z",
    "2031-01-01T22:00",
    "infinity",
    "2031-01-01T01:00Z",
    null,
    create.end,
  ])
    assert.equal(await write(db, { ...create, start }), "invalid");
  assert.equal(await write(db, create), "saved");
  const { id } = (await read(db)).shifts[0];
  let seed = 170603;
  const blanks = Array.from({ length: 16 }, () =>
    String.fromCharCode(
      ...Array.from(
        { length: 12 },
        () => 0x2000 + ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 12),
      ),
    ),
  );
  for (const title of ["", null, "   ", "\n", "\u00a0", "x".repeat(121), false, ...blanks])
    assert.equal(
      await write(db, { op: "assign", id, revision: 1, title }),
      "invalid",
      String(title),
    );
  await staff(db);
  assert.equal(await write(db, { op: "in", id, revision: 1 }, sid), "closed");
  await claims(db);
  await db.exec("begin");
  assert.equal(await write(db, { op: "cancel", id, revision: 1 }), "saved");
  await db.exec("rollback");
  await db.exec(
    `reset role;create function public.skip_shift() returns trigger language plpgsql as $$begin return null;end;$$;create trigger skip before insert on shopthie_private.shift_audit for each row execute function public.skip_shift();set role authenticated`,
  );
  await assert.rejects(write(db, { op: "cancel", id, revision: 1 }), { code: "P0001" });
  assert.equal((await read(db)).shifts[0].revision, 1);
  await db.exec("reset role");
  assert.equal(await value(db, "(select count(*)::int from shopthie_private.shift_audit)"), 1);
  assert.equal(
    await value(
      db,
      `(select bool_and(not has_table_privilege(role,'shopthie_private.'||rel,'select,insert,update,delete,truncate,references,trigger')) from unnest(array['anon','authenticated','service_role']) role cross join unnest(array['shifts','shift_people','shift_audit']) rel)`,
    ),
    true,
  );
  assert.equal(
    await value(
      db,
      `(select count(*)=6 and bool_and(not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('service_role',p.oid,'execute') and has_function_privilege('authenticated',p.oid,'execute')=(p.proname not in ('shift_lock','shift_proof')) and p.proconfig @> array['search_path=""']) from pg_proc p where p.pronamespace in ('public'::regnamespace,'shopthie_private'::regnamespace) and p.proname ~ '^(shopthie_)?shift_')`,
    ),
    true,
  );
});
