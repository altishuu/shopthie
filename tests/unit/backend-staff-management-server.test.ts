import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import * as adapter from "../../src/modules/staff-management/adapter.ts";
import * as service from "../../src/modules/staff-management/service.ts";

const actorId = "00000000-0000-4000-8000-000000000001";
const targetId = "00000000-0000-4000-8000-000000000002";
type Wrappers = Record<string, (...args: unknown[]) => Promise<unknown>>;
function load(file: string, mocks: Record<string, unknown>): Wrappers {
  const source = new URL("../../src/modules/staff-management/" + file, import.meta.url);
  assert.ok(existsSync(source), `${file} exists`);
  const code = ts.transpileModule(readFileSync(source, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: (name: string) => {
      assert.ok(Object.hasOwn(mocks, name), `unexpected dependency ${name}`);
      return mocks[name];
    },
  });
  return exports;
}
function form(change = false) {
  const data = new FormData();
  data.set("expected_subject", actorId);
  data.set("username", "Display_Name");
  data.set("reason", "staff_assignment");
  if (change) {
    data.set("target_subject", targetId);
    data.set("desired_role", "admin");
    data.set("revision", "0");
    data.set("confirm_change", "yes");
  }
  return data;
}
function fixture() {
  const calls: unknown[] = [];
  let sequence = 0;
  const mocks = {
    "server-only": {},
    "next/cache": {
      revalidatePath: (path: string, type: string) => calls.push(["invalidate", path, type]),
    },
    "@/platform/supabase/server": {
      createIdentityClient: async (write = false) => {
        const request = ++sequence;
        calls.push(["client", request, write]);
        return {
          auth: {
            getClaims: async () => {
              calls.push([request, "claims"]);
              return { data: { claims: { sub: actorId, aal: "aal2" } }, error: null };
            },
            getUser: async () => {
              calls.push([request, "user"]);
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
          rpc: async (name: string) => {
            calls.push([request, name]);
            const data =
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
                : name === "shopthie_staff_management_ready"
                  ? true
                  : {
                      subject: targetId,
                      username: "Display_Name",
                      role: name === "shopthie_staff_role_change" ? "admin" : "customer",
                      revision: name === "shopthie_staff_role_change" ? 1 : 0,
                    };
            return { data, error: null };
          },
        };
      },
    },
    "./adapter": adapter,
    "./service": service,
  };
  return { mocks, calls };
}

test("staff server/actions tracer uses a fresh official factory client per call, action-only writes and no implicit lookup on change", async () => {
  const { mocks, calls } = fixture();
  const server = load("server.ts", mocks),
    actions = load("actions.ts", mocks);
  assert.deepEqual(Object.keys(server), ["getStaffManagementPageState"]);
  assert.deepEqual(Object.keys(actions).sort(), [
    "changeStaffRoleAction",
    "checkStaffManagementSessionAction",
    "lookupStaffTargetAction",
  ]);
  assert.deepEqual(await server.getStaffManagementPageState(), {
    status: "ready",
    subject: actorId,
  });
  assert.deepEqual(
    await actions.checkStaffManagementSessionAction({ expected_subject: targetId }),
    { status: "ready", subject: actorId },
  );
  assert.equal(
    ((await actions.lookupStaffTargetAction(form())) as { status: string }).status,
    "ready",
  );
  assert.equal(
    ((await actions.changeStaffRoleAction(form(true))) as { status: string }).status,
    "success",
  );
  assert.deepEqual(calls, [
    ["client", 1, false],
    [1, "claims"],
    [1, "user"],
    [1, "shopthie_actor_context"],
    [1, "shopthie_staff_management_ready"],
    ["client", 2, true],
    [2, "claims"],
    [2, "user"],
    [2, "shopthie_actor_context"],
    [2, "shopthie_staff_management_ready"],
    ["client", 3, true],
    [3, "claims"],
    [3, "user"],
    [3, "shopthie_actor_context"],
    [3, "shopthie_staff_management_ready"],
    [3, "shopthie_staff_target_lookup"],
    ["client", 4, true],
    [4, "claims"],
    [4, "user"],
    [4, "shopthie_actor_context"],
    [4, "shopthie_staff_management_ready"],
    [4, "shopthie_staff_role_change"],
    ["invalidate", "/account", "layout"],
    ["invalidate", "/admin", "layout"],
  ]);
});

test("staff wrappers fail closed on SSR construction and post-mutation cache errors without raw diagnostics", async () => {
  const { mocks, calls } = fixture();
  mocks["@/platform/supabase/server"].createIdentityClient = async () => {
    throw Error("PRIVATE_PROVIDER");
  };
  const server = load("server.ts", mocks),
    actions = load("actions.ts", mocks);
  assert.deepEqual(
    await server.getStaffManagementPageState(),
    service.staffManagementUnavailable(),
  );
  assert.deepEqual(
    await actions.checkStaffManagementSessionAction(),
    service.staffManagementUnavailable(),
  );
  for (const name of ["lookupStaffTargetAction", "changeStaffRoleAction"]) {
    const result = await actions[name](form(true));
    assert.deepEqual(result, service.staffManagementFailure());
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  }
  assert.deepEqual(calls, [
    ["invalidate", "/account", "layout"],
    ["invalidate", "/admin", "layout"],
  ]);
  const cache = fixture();
  cache.mocks["next/cache"].revalidatePath = () => {
    throw Error("PRIVATE_CACHE");
  };
  const cachedActions = load("actions.ts", cache.mocks);
  const result = await cachedActions.changeStaffRoleAction(form(true));
  assert.deepEqual(result, service.staffManagementFailure());
  assert.equal(
    cache.calls.filter((call) => Array.isArray(call) && call[1] === "shopthie_staff_role_change")
      .length,
    1,
  );
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});
