import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";

const actorId = "00000000-0000-4000-8000-000000000001";
const targetId = "00000000-0000-4000-8000-000000000002";
async function adapter() {
  assert.ok(
    existsSync(new URL("../../src/modules/staff-management/adapter.ts", import.meta.url)),
    "staff adapter exists",
  );
  return import("../../src/modules/staff-management/adapter.ts");
}
function fixture() {
  const calls: unknown[] = [];
  const client = {
    auth: {
      getClaims: async () => {
        calls.push("claims");
        return { data: { claims: { sub: actorId, aal: "aal2" } }, error: null };
      },
      getUser: async () => {
        calls.push("user");
        return {
          data: {
            user: {
              id: actorId,
              email: "PRIVATE",
              email_confirmed_at: "2026-01-01",
              factors: [{ id: targetId, factor_type: "totp", status: "verified" }],
            },
          },
          error: null,
        };
      },
    },
    rpc: async (name: string, params?: unknown) => {
      calls.push([name, params]);
      return {
        data:
          name === "shopthie_actor_context"
            ? [
                {
                  user_id: actorId,
                  role: "owner",
                  status: "active",
                  aal: "aal2",
                  mfa_required: true,
                },
              ]
            : true,
        error: null,
      };
    },
  };
  return { client, calls };
}

test("staff adapter verifies identity on the same request client and uses exact native RPC names and parameter bindings only", async () => {
  const { createStaffManagementTransport } = await adapter();
  const { client, calls } = fixture();
  const port = createStaffManagementTransport(client as unknown as SupabaseClient);
  const identity = await port.identity();
  assert.equal(identity.status, "active");
  if (identity.status === "active") assert.equal(identity.actor.role, "owner");
  assert.deepEqual(calls, ["claims", "user", ["shopthie_actor_context", undefined]]);
  calls.length = 0;
  await port.ready();
  await port.lookup({ username: "Display_Name", reason: "staff_assignment" });
  await port.change({
    targetSubject: targetId,
    username: "Display_Name",
    desiredRole: "admin",
    revision: 8,
    reason: "account_security",
  });
  assert.deepEqual(calls, [
    ["shopthie_staff_management_ready", undefined],
    ["shopthie_staff_target_lookup", { p_username: "Display_Name", p_reason: "staff_assignment" }],
    [
      "shopthie_staff_role_change",
      {
        p_target: targetId,
        p_username: "Display_Name",
        p_role: "admin",
        p_revision: 8,
        p_reason: "account_security",
      },
    ],
  ]);
});

test("staff adapter rereads current provider and membership evidence without session caching", async () => {
  const { createStaffManagementTransport } = await adapter();
  const { client, calls } = fixture();
  const port = createStaffManagementTransport(client as unknown as SupabaseClient);
  assert.equal((await port.identity()).status, "active");
  client.auth.getUser = async () => {
    calls.push("user");
    return {
      data: {
        user: { id: actorId, email: "PRIVATE", email_confirmed_at: "2026-01-01", factors: [] },
      },
      error: null,
    };
  };
  assert.equal((await port.identity()).status, "mfa_required");
  assert.deepEqual(calls, [
    "claims",
    "user",
    ["shopthie_actor_context", undefined],
    "claims",
    "user",
    ["shopthie_actor_context", undefined],
  ]);
});

test("staff adapter fails closed on claim/user/membership failures without exposing provider diagnostics", async () => {
  const { createStaffManagementTransport } = await adapter();
  for (const stage of ["claims", "user", "actor"] as const) {
    const { client, calls } = fixture();
    if (stage === "claims")
      client.auth.getClaims = async () => {
        throw Error("PRIVATE_CLAIMS");
      };
    if (stage === "user")
      client.auth.getUser = async () => {
        throw Error("PRIVATE_USER");
      };
    if (stage === "actor")
      client.rpc = async () => {
        throw Error("PRIVATE_MEMBERSHIP");
      };
    const port = createStaffManagementTransport(client as unknown as SupabaseClient);
    const state = await port.identity();
    assert.equal(state.status, "unavailable");
    assert.doesNotMatch(JSON.stringify(state), /PRIVATE/);
    assert.equal(
      calls.some((call) => Array.isArray(call) && String(call[0]).startsWith("shopthie_staff")),
      false,
    );
  }
  for (const status of [401, 503]) {
    const { client } = fixture();
    const denied = {
      ...client,
      auth: {
        ...client.auth,
        getClaims: async () => ({ data: null, error: { status, message: "PRIVATE" } }),
      },
    };
    const result = await createStaffManagementTransport(
      denied as unknown as SupabaseClient,
    ).identity();
    assert.equal(result.status, status === 401 ? "guest" : "unavailable");
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
});
