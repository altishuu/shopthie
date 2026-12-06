import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

const actor = "00000000-0000-4000-8000-000000000001";
const subject = "00000000-0000-4000-8000-000000000002";
const row = { subject, username: "Display_Name", role: "customer", revision: 0 };

async function policy() {
  assert.ok(
    existsSync(new URL("../../src/modules/staff-management/policy.ts", import.meta.url)),
    "staff policy exists",
  );
  return import("../../src/modules/staff-management/policy.ts");
}

test("staff decoder accepts only minimal plain own-data DTOs with canonical bounds", async () => {
  const { decodeStaffTarget } = await policy();
  assert.deepEqual(decodeStaffTarget(row), { valid: true, record: row });
  const decoded = decodeStaffTarget(row);
  assert.equal(decoded.valid, true);
  if (decoded.valid) assert.notEqual(decoded.record, row);
  let accessed = false;
  const getter = Object.defineProperty({ ...row }, "username", {
    enumerable: true,
    get() {
      accessed = true;
      return row.username;
    },
  });
  for (const value of [
    null,
    [],
    [row],
    Object.create(row),
    Object.assign(Object.create({ extra: 1 }), row),
    { ...row, email: "PRIVATE" },
    { ...row, [Symbol("hidden")]: "PRIVATE" },
    Object.defineProperty({ ...row }, "private", { value: "PRIVATE" }),
    getter,
    { ...row, subject: subject.toUpperCase().replace("000000000002", "ABCDEF000002") },
    { ...row, subject: subject + "\n" },
    { ...row, subject: "not-a-uuid" },
    { ...row, username: "ab" },
    { ...row, username: " Display_Name" },
    { ...row, username: "Display_Name\n" },
    { ...row, username: "Display_Name\r" },
    { ...row, username: "ábc" },
    { ...row, role: "owner" },
    { ...row, revision: -1 },
    { ...row, revision: 0.1 },
    { ...row, revision: "0" },
    { ...row, revision: NaN },
    { ...row, revision: Infinity },
    { ...row, revision: 2147483648 },
  ])
    assert.equal(decodeStaffTarget(value).valid, false);
  assert.equal(accessed, false);
  assert.equal(decodeStaffTarget({ ...row, revision: 2147483647 }).valid, true);
});

function form(change = false) {
  const result = new FormData();
  result.set("expected_subject", actor);
  result.set("username", row.username);
  result.set("reason", "staff_assignment");
  if (change) {
    result.set("target_subject", subject);
    result.set("desired_role", "admin");
    result.set("revision", "0");
    result.set("confirm_change", "yes");
  }
  return result;
}

test("staff forms reject missing, duplicate, unknown, binary and unbound change fields", async () => {
  const { validateStaffInput } = await policy();
  assert.equal(typeof validateStaffInput, "function");
  assert.deepEqual(validateStaffInput(form(), false), {
    valid: true,
    expectedSubject: actor,
    username: row.username,
    reason: "staff_assignment",
  });
  assert.deepEqual(validateStaffInput(form(true), true), {
    valid: true,
    expectedSubject: actor,
    username: row.username,
    reason: "staff_assignment",
    targetSubject: subject,
    desiredRole: "admin",
    revision: 0,
  });
  for (const change of [false, true]) {
    for (const key of form(change).keys()) {
      const missing = form(change);
      missing.delete(key);
      const duplicate = form(change);
      duplicate.append(key, String(duplicate.get(key)));
      const binary = form(change);
      binary.set(key, new Blob(["private"]));
      for (const bad of [missing, duplicate, binary])
        assert.equal(validateStaffInput(bad, change).valid, false, key);
    }
    for (const key of ["email", "role", "actor", "factor_id", "code", "status", "__proto__"]) {
      const bad = form(change);
      bad.append(key, "PRIVATE");
      assert.equal(validateStaffInput(bad, change).valid, false, key);
    }
    const framework = form(change);
    framework.append("$ACTION_ID_fixture", "");
    assert.equal(validateStaffInput(framework, change).valid, true);
    const fileAction = form(change);
    fileAction.append("$ACTION_ID_fixture", new Blob(["bad"]));
    assert.equal(validateStaffInput(fileAction, change).valid, false);
  }
  for (const [key, value] of [
    ["expected_subject", actor + "\n"],
    ["target_subject", actor],
    ["target_subject", subject + "\n"],
    ["username", " Display_Name"],
    ["username", "Display_Name\r"],
    ["username", "ab"],
    ["reason", "free text"],
    ["desired_role", "owner"],
    ["confirm_change", "no"],
    ["revision", "01"],
    ["revision", "+1"],
    ["revision", "1.0"],
    ["revision", "-1"],
    ["revision", "0\n"],
    ["revision", "2147483647"],
    ["revision", "2147483648"],
  ]) {
    const bad = form(true);
    bad.set(key, value);
    assert.equal(validateStaffInput(bad, true).valid, false, `${key}:${value}`);
  }
  const bound = form(true);
  bound.set("reason", "account_security");
  bound.set("desired_role", "customer");
  bound.set("revision", "2147483646");
  assert.equal(validateStaffInput(bound, true).valid, true);
});

test("staff validation requires actual FormData rather than an entries-compatible object", async () => {
  const { validateStaffInput } = await policy();
  for (const impostor of [
    null,
    undefined,
    [],
    {},
    new Map(form()),
    { entries: () => form().entries() },
  ]) {
    assert.equal(validateStaffInput(impostor as FormData, false).valid, false);
  }
});
