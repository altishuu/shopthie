import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import type { IdentityState } from "../../src/modules/identity/types.ts";
import type {
  StaffManagementTransport,
  StaffRpcResult,
} from "../../src/modules/staff-management/service.ts";

const actorId = "00000000-0000-4000-8000-000000000001";
const targetId = "00000000-0000-4000-8000-000000000002";
const row = { subject: targetId, username: "Display_Name", role: "customer", revision: 0 };
function owner(): IdentityState {
  return {
    status: "active",
    email: "PRIVATE",
    actor: { userId: actorId, role: "owner", status: "active", aal: "aal2", hasVerifiedMfa: true },
  };
}
function fixture() {
  const calls: string[] = [];
  const port: StaffManagementTransport = {
    identity: async () => {
      calls.push("identity");
      return owner();
    },
    ready: async () => {
      calls.push("ready");
      return { data: true, error: null };
    },
    lookup: async () => {
      calls.push("lookup");
      return { data: row, error: null };
    },
    change: async () => {
      calls.push("change");
      return { data: { ...row, role: "admin", revision: 1 }, error: null };
    },
  };
  return { port, calls };
}
function form(change = false) {
  const data = new FormData();
  data.set("expected_subject", actorId);
  data.set("username", "display_name");
  data.set("reason", "staff_assignment");
  if (change) {
    data.set("username", row.username);
    data.set("target_subject", targetId);
    data.set("desired_role", "admin");
    data.set("revision", "0");
    data.set("confirm_change", "yes");
  }
  return data;
}
async function service() {
  assert.ok(
    existsSync(new URL("../../src/modules/staff-management/service.ts", import.meta.url)),
    "staff service exists",
  );
  return import("../../src/modules/staff-management/service.ts");
}

test("staff page uses current active Owner eligibility and specialized native readiness only", async () => {
  const { readStaffManagementPage } = await service();
  const { port, calls } = fixture();
  assert.deepEqual(await readStaffManagementPage(port), { status: "ready", subject: actorId });
  assert.deepEqual(calls, ["identity", "ready"]);
  for (const identity of [
    { status: "guest" },
    { status: "mfa_required" },
    { status: "unavailable", message: "PRIVATE" },
    { status: "suspended" },
    { status: "unprovisioned" },
    { status: "unverified" },
    ...["admin", "customer"].map((role) => ({
      ...owner(),
      actor: { ...(owner() as Extract<IdentityState, { status: "active" }>).actor, role },
    })),
    ...[
      { status: "suspended" },
      { aal: "aal1" },
      { hasVerifiedMfa: false },
      { userId: actorId + "\n" },
    ].map((patch) => ({
      ...owner(),
      actor: { ...(owner() as Extract<IdentityState, { status: "active" }>).actor, ...patch },
    })),
  ]) {
    const { port, calls } = fixture();
    port.identity = async () => identity as IdentityState;
    const result = await readStaffManagementPage(port);
    assert.notEqual(result.status, "ready");
    assert.deepEqual(calls, []);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
  for (const enabledModules of [[], ["staff"], ["profiles", "staff", "unknown"]]) {
    const { port, calls } = fixture();
    port.enabledModules = enabledModules;
    assert.equal((await readStaffManagementPage(port)).status, "denied");
    assert.deepEqual(calls, ["identity"]);
  }
  for (const result of [
    { data: false, error: null },
    { data: 1, error: null },
    { data: true, error: { message: "PRIVATE" } },
  ]) {
    port.ready = async () => result;
    assert.notEqual((await readStaffManagementPage(port)).status, "ready");
  }
  port.identity = async () => {
    throw Error("PRIVATE");
  };
  assert.equal((await readStaffManagementPage(port)).status, "unavailable");
});

test("staff lookup uses audited native facts, preserved case and no reread before disclosing a bound minimal DTO", async () => {
  const { lookupStaffTarget } = await service();
  assert.equal(typeof lookupStaffTarget, "function");
  const { port, calls } = fixture();
  port.lookup = async (input) => {
    calls.push("lookup");
    assert.deepEqual(input, { username: "display_name", reason: "staff_assignment" });
    return { data: row, error: null };
  };
  const result = await lookupStaffTarget(port, form());
  assert.equal(result.status, "ready");
  assert.deepEqual(result.record, row);
  assert.deepEqual(Object.keys(result).sort(), ["message", "record", "status"]);
  assert.deepEqual(calls, ["identity", "ready", "lookup"]);
  port.lookup = async () => ({ data: { ...row, role: "admin" }, error: null });
  assert.equal((await lookupStaffTarget(port, form())).record?.role, "admin");
  port.lookup = async () => ({ data: null, error: null });
  assert.equal((await lookupStaffTarget(port, form())).status, "not_found");
  for (const response of [
    { data: { ...row, subject: actorId }, error: null },
    { data: { ...row, username: "Foreign_User" }, error: null },
    { data: { ...row, email: "PRIVATE" }, error: null },
    { data: { ...row, role: "owner" }, error: null },
    { data: [row], error: null },
    { data: row, error: { message: "PRIVATE_AUDIT" } },
    { data: undefined, error: null },
    { data: row, error: undefined },
  ]) {
    port.lookup = async () => response;
    const result = await lookupStaffTarget(port, form());
    assert.equal(result.status, "error");
    assert.equal(result.record, null);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
  port.lookup = async () => {
    throw Error("PRIVATE");
  };
  assert.equal((await lookupStaffTarget(port, form())).record, null);
});

test("staff lookup rejects invalid forms and stale actor assertions before native target access", async () => {
  const { lookupStaffTarget } = await service();
  for (const key of ["expected_subject", "username", "reason", "extra"]) {
    const { port, calls } = fixture();
    const bad = form();
    bad.set(key, "INVALID VALUE");
    assert.equal((await lookupStaffTarget(port, bad)).status, "error");
    assert.deepEqual(calls, []);
  }
  const { port, calls } = fixture();
  const stale = form();
  stale.set("expected_subject", targetId);
  assert.equal((await lookupStaffTarget(port, stale)).record, null);
  assert.deepEqual(calls, ["identity"]);
  for (const readiness of [
    { data: false, error: null },
    { data: true, error: { message: "PRIVATE" } },
    { data: "true", error: null },
  ]) {
    calls.length = 0;
    port.ready = async () => {
      calls.push("ready");
      return readiness;
    };
    assert.equal((await lookupStaffTarget(port, form())).status, "error");
    assert.deepEqual(calls, ["identity", "ready"]);
  }
});

test("staff change directly invokes the atomic native writer once with exact lookup bindings and validates all postconditions", async () => {
  const { changeStaffRole } = await service();
  assert.equal(typeof changeStaffRole, "function");
  const { port, calls } = fixture();
  port.lookup = async () => {
    assert.fail("mutation must not perform hidden audited lookup");
  };
  port.change = async (input) => {
    calls.push("change");
    assert.deepEqual(input, {
      targetSubject: targetId,
      username: row.username,
      desiredRole: "admin",
      revision: 0,
      reason: "staff_assignment",
    });
    return { data: { ...row, role: "admin", revision: 1 }, error: null };
  };
  const result = await changeStaffRole(port, form(true));
  assert.equal(result.status, "success");
  assert.deepEqual(result.record, { ...row, role: "admin", revision: 1 });
  assert.deepEqual(Object.keys(result).sort(), ["message", "record", "status"]);
  assert.deepEqual(calls, ["identity", "ready", "change"]);
  const revoke = form(true);
  revoke.set("desired_role", "customer");
  revoke.set("revision", "12");
  revoke.set("reason", "account_security");
  port.change = async (input) => {
    assert.equal(input.desiredRole, "customer");
    assert.equal(input.revision, 12);
    return { data: { ...row, revision: 13 }, error: null };
  };
  assert.equal((await changeStaffRole(port, revoke)).status, "success");
  const maximum = form(true);
  maximum.set("revision", "2147483646");
  port.change = async () => ({
    data: { ...row, role: "admin", revision: 2147483647 },
    error: null,
  });
  assert.equal((await changeStaffRole(port, maximum)).status, "success");
  for (const data of [
    null,
    undefined,
    [row],
    { ...row, role: "admin", revision: 0 },
    { ...row, role: "admin", revision: 2 },
    { ...row, revision: 1 },
    { ...row, role: "owner", revision: 1 },
    { ...row, role: "admin", revision: 1, subject: actorId },
    { ...row, role: "admin", revision: 1, username: row.username.toLowerCase() },
    { ...row, role: "admin", revision: 1, username: "Foreign_User" },
    { ...row, role: "admin", revision: 1, email: "PRIVATE" },
  ]) {
    let writes = 0;
    port.change = async () => {
      writes++;
      return { data, error: null };
    };
    const result = await changeStaffRole(port, form(true));
    assert.equal(result.status, "error");
    assert.equal(result.record, null);
    assert.equal(writes, 1);
    assert.match(result.message, /fresh.*lookup/i);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
});

test("staff mutation recognizes only the exact conflict pair, never retries and clears every failed or uncertain result", async () => {
  const { changeStaffRole } = await service();
  for (const [error, expected] of [
    [{ code: "P0001", message: "staff_management_conflict" }, "conflict"],
    [{ code: "42501", message: "staff_management_conflict" }, "error"],
    [{ code: "P0001", message: "staff_management_conflict\n" }, "error"],
    [{ code: "P0001", message: "PRIVATE" }, "error"],
    [{ code: "22023", message: "staff_management_unchanged" }, "error"],
    [Object.create({ code: "P0001", message: "staff_management_conflict" }), "error"],
    ["PRIVATE", "error"],
    [undefined, "error"],
  ] as const) {
    const { port, calls } = fixture();
    port.change = async () => {
      calls.push("change");
      return { data: { ...row, role: "admin", revision: 1 }, error } as StaffRpcResult;
    };
    const result = await changeStaffRole(port, form(true));
    assert.equal(result.status, expected);
    assert.equal(result.record, null);
    assert.deepEqual(calls, ["identity", "ready", "change"]);
    assert.match(result.message, /fresh.*lookup/i);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
  const { port, calls } = fixture();
  port.change = async () => {
    calls.push("change");
    throw Error("PRIVATE_NETWORK");
  };
  assert.equal((await changeStaffRole(port, form(true))).record, null);
  assert.deepEqual(calls, ["identity", "ready", "change"]);
  for (const data of [form(), new FormData()]) {
    calls.length = 0;
    assert.equal((await changeStaffRole(port, data)).status, "error");
    assert.deepEqual(calls, []);
  }
  const stale = form(true);
  stale.set("expected_subject", "00000000-0000-4000-8000-000000000003");
  calls.length = 0;
  assert.equal((await changeStaffRole(port, stale)).record, null);
  assert.deepEqual(calls, ["identity"]);
  calls.length = 0;
  port.ready = async () => {
    calls.push("ready");
    return { data: false, error: null };
  };
  assert.equal((await changeStaffRole(port, form(true))).record, null);
  assert.deepEqual(calls, ["identity", "ready"]);
});

test("all staff operations deny non-Owners, inactive or malformed actors and disabled modules without native access", async () => {
  const { readStaffManagementPage, lookupStaffTarget, changeStaffRole } = await service();
  const current = owner() as Extract<IdentityState, { status: "active" }>;
  for (const identity of [
    { status: "guest" },
    { status: "mfa_required" },
    { status: "suspended" },
    ...[
      { role: "admin" },
      { role: "customer" },
      { role: "unknown" },
      { status: "pending" },
      { status: "suspended" },
      { aal: "aal1" },
      { aal: "invalid" },
      { hasVerifiedMfa: false },
      { userId: null },
      { userId: { toString: () => actorId } },
    ].map((patch) => ({ ...current, actor: { ...current.actor, ...patch } })),
  ]) {
    const { port, calls } = fixture();
    port.identity = async () => identity as IdentityState;
    assert.notEqual((await readStaffManagementPage(port)).status, "ready");
    assert.equal((await lookupStaffTarget(port, form())).record, null);
    assert.equal((await changeStaffRole(port, form(true))).record, null);
    assert.deepEqual(calls, []);
  }
  for (const enabledModules of [[], ["staff"], ["profiles", "staff", "unknown"]]) {
    const { port, calls } = fixture();
    port.enabledModules = enabledModules;
    assert.equal((await lookupStaffTarget(port, form())).record, null);
    assert.equal((await changeStaffRole(port, form(true))).record, null);
    assert.deepEqual(calls, ["identity", "identity"]);
  }
});
