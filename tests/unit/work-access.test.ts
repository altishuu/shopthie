import test from "node:test";
import assert from "node:assert/strict";
import {
  safeLoginReturnPath,
  accountDestinationAfterLogin,
} from "../../src/modules/identity/policy.ts";
import { parseOperation, readSelection } from "../../src/modules/work/catalog.ts";
import { decodeAccess, adminScopes } from "../../src/modules/work/policy.ts";
import {
  readWorkAccess,
  changeWorkAssignment,
  type WorkManagementTransport,
} from "../../src/modules/work/service.ts";

test("work service consumes numeric grant generations and checks provider factor", async () => {
  const port = {
    verify: async () => ({ user, claims }),
    actor: async () => [actor],
    access: async () => ({ data: self, error: null }),
  };
  assert.equal((await readWorkAccess(port)).status, "ready");
  assert.equal(
    (
      await readWorkAccess({
        ...port,
        verify: async () => ({ user: { ...user, factors: [] }, claims }),
      })
    ).status,
    "denied",
  );
});

test("Owner-only assignments: exact forms reject mixed scope, duplicate and extra fields (seed 70105)", async () => {
  let calls = 0;
  const port: WorkManagementTransport = {
    identity: async () => ({
      status: "active",
      email: user.email,
      actor: {
        userId: subject,
        role: "owner",
        status: "active",
        aal: "aal2",
        hasVerifiedMfa: true,
      },
    }),
    ready: async () => ({ data: true, error: null }),
    target: async () => ({ data: null, error: null }),
    change: async () => {
      calls++;
      return { data: 1, error: null };
    },
  };
  let seed = 70105;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  for (const scope of ["employment", ...adminScopes]) {
    const form = new FormData();
    for (const [k, v] of Object.entries({
      expected_subject: subject,
      target_subject: factor,
      username: "Fixture_Target",
      reason: "staff_assignment",
      scope,
      grant: "true",
      revision: "0",
      status_revision: "0",
      generation: "0",
      confirm_change: "yes",
    }))
      form.set(k, v);
    assert.equal((await changeWorkAssignment(port, form)).status, "success");
    const before = calls;
    const keys = [...form.keys(), "price", "role", "publish"];
    for (let i = 0; i < 24; i++) {
      const key = keys[next() % keys.length];
      const original = form.get(key);
      form.append(key, String(next()));
      assert.equal((await changeWorkAssignment(port, form)).status, "error");
      form.delete(key);
      if (typeof original === "string") form.set(key, original);
    }
    assert.equal(calls, before);
  }
});

const subject = "00000000-0000-4000-8000-000000000001";
const session = "00000000-0000-4000-8000-000000000002";
const factor = "00000000-0000-4000-8000-000000000003";
const self = { subject, session, factor, role: "customer", grants: { employment: 1 } };
const factors = [{ id: factor, status: "verified", factor_type: "totp" }];
const user = {
  id: subject,
  email: "fixture@example.invalid",
  email_confirmed_at: "2026-01-01",
  factors,
};
const actor = {
  user_id: subject,
  status: "active",
  aal: "aal2",
  mfa_required: true,
  role: "customer",
};
const claims = { sub: subject, aal: "aal2", session_id: session };

test("only exact /staff is a safe work return", () => {
  assert.equal(safeLoginReturnPath("/staff"), "/staff");
  assert.equal(
    accountDestinationAfterLogin({ status: "mfa_required", role: "customer" }, "/staff"),
    "/account/security?next=/staff",
  );
  for (const path of [
    "/staff/",
    "//staff",
    "/staff?role=admin",
    "/staff#x",
    "/staff%2Fadmin",
    "/staff\n",
  ]) {
    assert.equal(safeLoginReturnPath(path), "/account");
    assert.equal(
      accountDestinationAfterLogin({ status: "mfa_required", role: "customer" }, path),
      "/account/security",
    );
  }
});

test("scoped RPC inputs and projections cannot combine copy, commerce or publication (seed 50617)", () => {
  const base = { id: "work-speaker", revision: "2" };
  const dto = { id: base.id, name: "Saved", revision: 2 };
  assert.deepEqual(readSelection("copy", [{ ...dto, description: "Example" }]), [
    { ...dto, description: "Example" },
  ]);
  assert.deepEqual(readSelection("pricing", [{ ...dto, price_minor: 10 }]), [
    { ...dto, priceMinor: 10 },
  ]);
  for (const scope of ["copy", "pricing", "publish"] as const) {
    assert.equal(readSelection(scope, [{ ...dto, description: "Example", price_minor: 10 }]), null);
    const form = new FormData();
    const fields =
      scope === "copy"
        ? { name: "Example", description: "Text" }
        : scope === "pricing"
          ? { price: "0.10" }
          : { confirm: "yes" };
    for (const [key, value] of Object.entries({ ...base, ...fields })) form.set(key, value);
    assert.ok(parseOperation(scope, form));
    for (const other of ["copy", "pricing", "publish"] as const)
      if (other !== scope) assert.equal(parseOperation(other, form), null);
    let seed = 50617;
    for (let i = 0; i < 48; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const key = [
        "name",
        "description",
        "price",
        "stock",
        "revision",
        "id",
        "scope",
        "confirm",
        "generation",
      ][seed % 9];
      const original = form.get(key);
      form.append(key, String(seed));
      assert.equal(parseOperation(scope, form), null);
      form.delete(key);
      if (typeof original === "string") form.set(key, original);
    }
  }
});

test("server binds work projection to live subject, session, role and the verified provider TOTP", () => {
  assert.deepEqual(decodeAccess(user, claims, [actor], self), {
    subject,
    session,
    role: "customer",
    grants: { employment: 1 },
  });
  for (const patch of [
    { subject: session },
    { session: factor },
    { factor: subject },
    { role: "admin" },
    { grants: {} },
    { grants: { employment: 1, pricing: 1 } },
    { grants: { employment: 0 } },
    { extra: true },
  ])
    assert.equal(decodeAccess(user, claims, [actor], { ...self, ...patch }), null);
  for (const patch of [
    { status: "suspended" },
    { user_id: session },
    { aal: "aal1" },
    { mfa_required: false },
  ])
    assert.equal(decodeAccess(user, claims, [{ ...actor, ...patch }], self), null);
  for (const patch of [{ id: session }, { factor_type: "phone" }, { status: "unverified" }])
    assert.equal(
      decodeAccess({ ...user, factors: [{ ...factors[0], ...patch }] }, claims, [actor], self),
      null,
    );
});
