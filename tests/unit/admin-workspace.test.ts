import assert from "node:assert/strict";
import test from "node:test";
import { adminTaskLinks, readAdminTasks } from "../../src/modules/staff/workspace-tasks.ts";
import type { StaffPageState } from "../../src/modules/staff/types.ts";

const ready = { status: "ready", subject: "staff-a" } as const;
const owner = { status: "ready", entry: { subject: "staff-a", role: "owner" } } as const;
const admin = { ...owner, entry: { ...owner.entry, role: "admin" } } as const;
const unavailable = { status: "unavailable", message: "unavailable" } as const;

function readers() {
  const calls: string[] = [];
  return {
    calls,
    lookup: async () => (calls.push("lookup"), ready),
    audit: async () => (calls.push("audit"), ready),
    management: async () => (calls.push("management"), ready),
    catalog: async () => (calls.push("catalog"), true),
  };
}

const hrefs = async (staff: StaffPageState, checks: Parameters<typeof readAdminTasks>[1]) =>
  (await readAdminTasks(staff, checks)).map((entry) => entry.href);

test("pending, guest, MFA, unavailable and denied never probe restricted tasks", async () => {
  const checks = readers();
  for (const state of [
    { status: "guest" },
    { status: "mfa_required" },
    { status: "denied", message: "denied" },
    unavailable,
  ] as const) {
    assert.deepEqual(await hrefs(state, checks), []);
  }
  assert.deepEqual(checks.calls, []);
});

test("shift calendar requires a same-subject scheduling check for Admin or Owner", async () => {
  for (const actor of [admin, owner]) {
    const checks = { ...readers(), scheduling: async () => ready };
    assert.ok((await hrefs(actor, checks)).includes("/admin/shifts"));
    assert.ok(
      !(
        await hrefs(actor, { ...checks, scheduling: async () => ({ ...ready, subject: "other" }) })
      ).includes("/admin/shifts"),
    );
  }
});
test("only Owners probe Owner-only management and catalog readiness", async () => {
  const checks = readers();
  assert.deepEqual(await hrefs(admin, checks), ["/admin/customers", "/admin/audit"]);
  assert.deepEqual(checks.calls.sort(), ["audit", "lookup"]);
  assert.deepEqual(await hrefs(owner, readers()), [
    "/admin/customers",
    "/admin/audit",
    "/admin/staff",
    "/admin/products",
  ]);
});

test("scoped Products requires a same-subject grant, never probes the Owner editor", async () => {
  const checks = readers();
  assert.deepEqual(await hrefs(admin, { ...checks, scoped: async () => ready }), [
    "/admin/customers",
    "/admin/audit",
    "/admin/products",
  ]);
  assert.deepEqual(
    await hrefs(admin, { ...checks, scoped: async () => ({ ...ready, subject: "staff-b" }) }),
    ["/admin/customers", "/admin/audit"],
  );
  assert.ok(!checks.calls.includes("catalog"));
});

test("restricted task availability fails independently on wrong subject, rejection, or unavailable catalog", async () => {
  assert.deepEqual(
    await hrefs(owner, {
      ...readers(),
      lookup: async () => ({ ...ready, subject: "staff-b" }),
      audit: async () => {
        throw new Error("private upstream failure");
      },
      management: async () => unavailable,
      catalog: async () => false,
    }),
    [],
  );
  assert.deepEqual(
    await hrefs(owner, {
      ...readers(),
      audit: async () => unavailable,
      catalog: async () => false,
    }),
    ["/admin/customers", "/admin/staff"],
  );
});

test("current task distinguishes the page from nested Products sections and never invents a link", () => {
  assert.deepEqual(
    adminTaskLinks("/admin", []).map((entry) => entry.current),
    ["page"],
  );
  const products = { href: "/admin/products", label: "Products" } as const;
  assert.deepEqual(
    adminTaskLinks("/admin/products/drafts", [products]).map((entry) => entry.current),
    [undefined, "location"],
  );
  assert.deepEqual(
    adminTaskLinks("/admin/products/drafts", []).map((entry) => entry.current),
    [undefined],
  );
  const orders = { href: "/admin/orders", label: "Order fulfillment" } as const;
  assert.deepEqual(
    adminTaskLinks("/admin/orders/00000000-0000-4000-8000-000000000001", [orders]).map(
      (entry) => entry.current,
    ),
    [undefined, "location"],
  );
});
