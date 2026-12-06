import assert from "node:assert/strict";
import test from "node:test";

const userId = "00000000-0000-4000-8000-000000000001";
const otherId = "00000000-0000-4000-8000-000000000002";
const customer = {
  userId,
  role: "customer" as const,
  status: "active" as const,
  aal: "aal1" as const,
  hasVerifiedMfa: false,
};
const enabled = [
  "profiles",
  "geography",
  "addresses",
  "customer_lookup",
  "customer_status",
  "audit_view",
  "staff",
  "support",
];

test("Area14 audited staff management never grants an unaudited role transition", async () => {
  const { authorize } = await import("../../src/modules/access/permissions.ts");
  const owner = { ...customer, role: "owner" as const, aal: "aal2" as const, hasVerifiedMfa: true };
  assert.deepEqual(
    authorize(
      owner,
      {
        permission: "staff.manage",
        resourceOwnerId: otherId,
        targetRole: "customer",
        desiredRole: "admin",
        supportReason: "staff_assignment",
      },
      ["profiles", "staff"],
    ),
    { allowed: true, requiresAudit: true },
  );
});

test("Area14 staff management requires a fixed audit reason", async () => {
  const { authorize } = await import("../../src/modules/access/permissions.ts");
  const owner = { ...customer, role: "owner" as const, aal: "aal2" as const, hasVerifiedMfa: true };
  const request = {
    permission: "staff.manage",
    resourceOwnerId: otherId,
    targetRole: "admin",
    desiredRole: "customer",
  };
  for (const supportReason of ["staff_assignment", "account_security"])
    assert.deepEqual(authorize(owner, { ...request, supportReason }, ["profiles", "staff"]), {
      allowed: true,
      requiresAudit: true,
    });
  for (const supportReason of [
    "",
    "profile_help",
    "STAFF_ASSIGNMENT",
    "staff_assignment ",
    undefined,
  ])
    assert.equal(
      authorize(owner, { ...request, supportReason }, ["profiles", "staff"]).allowed,
      false,
    );
});

test("Area14 staff management rejects role no-ops", async () => {
  const { authorize } = await import("../../src/modules/access/permissions.ts");
  const owner = { ...customer, role: "owner" as const, aal: "aal2" as const, hasVerifiedMfa: true };
  for (const role of ["customer", "admin"])
    assert.equal(
      authorize(
        owner,
        {
          permission: "staff.manage",
          resourceOwnerId: otherId,
          targetRole: role,
          desiredRole: role,
          supportReason: "account_security",
        },
        ["profiles", "staff"],
      ).allowed,
      false,
    );
});

test("profile support is a separate Customer-only audited scope with explicit staff grants", async () => {
  const { authorize, rolePermissions, permissionDefinitions } =
    await import("../../src/modules/access/permissions.ts");
  const { resolveBackendModules, backendModuleDependencies } =
    await import("../../src/modules/registry.ts");
  const modules = ["profiles", "customer_lookup", "profile_support"];
  const request = {
    permission: "support.profile.read",
    resourceOwnerId: otherId,
    targetRole: "customer",
    supportReason: "profile_help",
  };
  for (const role of ["owner", "admin"] as const) {
    const actor = { ...customer, role, aal: "aal2" as const, hasVerifiedMfa: true };
    assert.deepEqual(authorize(actor, request, modules), { allowed: true, requiresAudit: true });
    assert.ok(rolePermissions[role].includes("support.profile.read"));
    for (const patch of [
      { resourceOwnerId: userId },
      { resourceOwnerId: undefined },
      { targetRole: "owner" },
      { targetRole: "admin" },
      { targetRole: undefined },
      { supportReason: "account_access" },
      { supportReason: "address_help" },
      { supportReason: "PROFILE_HELP" },
      { supportReason: "profile_help " },
      { supportReason: undefined },
    ])
      assert.equal(authorize(actor, { ...request, ...patch }, modules).allowed, false);
    for (const patch of [
      { status: "suspended" },
      { status: "pending" },
      { aal: "aal1" },
      { aal: undefined },
      { hasVerifiedMfa: false },
      { hasVerifiedMfa: undefined },
      { role: "manager" },
    ])
      assert.equal(
        authorize({ ...actor, ...patch } as typeof actor, request, modules).allowed,
        false,
      );
    for (const unavailable of [
      [],
      ["profiles", "customer_lookup"],
      ["profile_support"],
      [...modules, "unknown"],
    ])
      assert.equal(authorize(actor, request, unavailable).allowed, false);
    assert.equal(
      authorize(actor, { ...request, permission: "support.private.read" }, modules).allowed,
      false,
    );
    assert.equal(
      authorize(
        actor,
        {
          permission: "staff.manage",
          resourceOwnerId: otherId,
          targetRole: "customer",
          desiredRole: "admin",
        },
        modules,
      ).allowed,
      false,
    );
  }
  assert.equal(authorize(customer, request, modules).allowed, false);
  assert.equal(authorize(null, request, modules).allowed, false);
  assert.equal(rolePermissions.customer.includes("support.profile.read"), false);
  assert.deepEqual(permissionDefinitions["support.profile.read"], {
    module: "profile_support",
    scope: "profile_support",
  });
  assert.deepEqual(backendModuleDependencies.profile_support, [
    "customer_lookup",
    "profiles",
    "access",
    "audit",
  ]);
  assert.ok(resolveBackendModules(modules).includes("profile_support"));
});

test("own-profile access is bound to an active account and the actual owner", async () => {
  const { authorize } = await import("../../src/modules/access/permissions.ts");
  const own = { permission: "profile.read_own", resourceOwnerId: userId };
  assert.equal(authorize(customer, own, enabled).allowed, true);
  assert.equal(authorize(customer, { ...own, resourceOwnerId: otherId }, enabled).allowed, false);
  assert.equal(authorize(customer, { permission: own.permission }, enabled).allowed, false);
  assert.equal(authorize({ ...customer, status: "suspended" }, own, enabled).allowed, false);
  assert.equal(authorize(null, own, enabled).allowed, false);
});

test("staff and MFA-enrolled customers cannot bypass the second factor", async () => {
  const { authorize } = await import("../../src/modules/access/permissions.ts");
  const own = { permission: "profile.read_own", resourceOwnerId: userId };
  for (const role of ["owner", "admin"] as const) {
    assert.equal(authorize({ ...customer, role }, own, enabled).allowed, false);
    assert.equal(
      authorize({ ...customer, role, aal: "aal2", hasVerifiedMfa: true }, own, enabled).allowed,
      true,
    );
  }
  assert.equal(authorize({ ...customer, hasVerifiedMfa: true }, own, enabled).allowed, false);
  assert.equal(
    authorize({ ...customer, hasVerifiedMfa: true, aal: "aal2" }, own, enabled).allowed,
    true,
  );
  for (const role of ["manager", "cashier", "__proto__", "toString"]) {
    const invalid = { ...customer, role } as unknown as Parameters<typeof authorize>[0];
    assert.equal(authorize(invalid, own, enabled).allowed, false);
  }
});

test("malformed or missing assurance never grants a Customer capability", async () => {
  const { authorize } = await import("../../src/modules/access/permissions.ts");
  for (const aal of [undefined, null, "unexpected"]) {
    const invalid = { ...customer, aal } as unknown as Parameters<typeof authorize>[0];
    assert.equal(
      authorize(invalid, { permission: "profile.read_own", resourceOwnerId: userId }, enabled)
        .allowed,
      false,
    );
  }
});

test("capabilities fail closed when their module is disabled or configuration is invalid", async () => {
  const { authorize } = await import("../../src/modules/access/permissions.ts");
  const own = { permission: "profile.read_own", resourceOwnerId: userId };
  assert.equal(authorize(customer, own).allowed, false);
  assert.equal(authorize(customer, own, ["addresses"]).allowed, false);
  assert.equal(authorize(customer, own, ["profiles"]).allowed, true);
  assert.equal(
    authorize(customer, { ...own, permission: "payments.charge" }, enabled).allowed,
    false,
  );
});

test("staff permissions enforce target scope and audited support obligations", async () => {
  const { authorize } = await import("../../src/modules/access/permissions.ts");
  const owner = { ...customer, role: "owner" as const, aal: "aal2" as const, hasVerifiedMfa: true };
  const admin = { ...customer, role: "admin" as const, aal: "aal2" as const, hasVerifiedMfa: true };
  assert.equal(
    authorize(admin, { permission: "customer.lookup", supportReason: "account_access" }, enabled)
      .allowed,
    true,
  );
  assert.equal(authorize(customer, { permission: "customer.lookup" }, enabled).allowed, false);
  const status = {
    permission: "customer.status.manage",
    supportReason: "account_security",
    resourceOwnerId: otherId,
    targetRole: "customer",
  };
  assert.equal(authorize(admin, status, enabled).allowed, true);
  assert.equal(authorize(admin, { ...status, targetRole: "owner" }, enabled).allowed, false);
  assert.equal(authorize(owner, { permission: "customer.status.manage" }, enabled).allowed, false);
  const assignment = {
    permission: "staff.manage",
    resourceOwnerId: otherId,
    targetRole: "customer",
    desiredRole: "admin",
    supportReason: "staff_assignment",
  };
  assert.equal(authorize(owner, assignment, enabled).allowed, true);
  assert.equal(authorize(admin, assignment, enabled).allowed, false);
  assert.equal(authorize(owner, { ...assignment, desiredRole: "owner" }, enabled).allowed, false);
  assert.equal(authorize(owner, { ...assignment, targetRole: "owner" }, enabled).allowed, false);
  assert.equal(
    authorize(owner, { ...assignment, resourceOwnerId: userId }, enabled).allowed,
    false,
  );
  const support = {
    permission: "support.private.read",
    resourceOwnerId: otherId,
    targetRole: "customer",
    supportReason: "profile_help",
  };
  assert.deepEqual(authorize(admin, support, enabled), { allowed: true, requiresAudit: true });
  assert.equal(authorize(admin, { ...support, supportReason: "" }, enabled).allowed, false);
  assert.equal(authorize(admin, { ...support, targetRole: "admin" }, enabled).allowed, false);
  assert.equal(
    authorize(admin, { permission: "audit.read", auditActorId: otherId }, enabled).allowed,
    false,
  );
  assert.equal(
    authorize(admin, { permission: "audit.read", auditActorId: userId }, enabled).allowed,
    true,
  );
  assert.equal(authorize(owner, { permission: "audit.read" }, enabled).allowed, true);
  for (const permission of ["profile.update_own", "address.manage_own"]) {
    assert.equal(
      authorize(customer, { permission, resourceOwnerId: userId }, enabled).allowed,
      true,
    );
    assert.equal(
      authorize(customer, { permission, resourceOwnerId: otherId }, enabled).allowed,
      false,
    );
  }
  for (const permission of ["__proto__", "toString", "roles.write", "payments.charge"]) {
    assert.equal(authorize(owner, { permission }, enabled).allowed, false);
  }
});
