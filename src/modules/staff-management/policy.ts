import type { StaffReason, StaffTarget } from "./types.ts";

export const staffSubjectPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/;
export const staffUsernamePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$(?![\s\S])/;

type LookupInput = { valid: true; expectedSubject: string; username: string; reason: StaffReason };
type ChangeInput = LookupInput & {
  targetSubject: string;
  desiredRole: StaffTarget["role"];
  revision: number;
};
export function validateStaffInput(form: FormData, change: true): ChangeInput | { valid: false };
export function validateStaffInput(form: FormData, change: false): LookupInput | { valid: false };
export function validateStaffInput(
  form: FormData,
  change: boolean,
): LookupInput | ChangeInput | { valid: false };
export function validateStaffInput(
  form: FormData,
  change: boolean,
): LookupInput | ChangeInput | { valid: false } {
  try {
    if (!(form instanceof FormData)) return { valid: false };
    const required = [
      "expected_subject",
      "username",
      "reason",
      ...(change ? ["target_subject", "desired_role", "revision", "confirm_change"] : []),
    ];
    const fields = new Map<string, string>();
    for (const [key, value] of form.entries()) {
      if (typeof value !== "string") return { valid: false };
      if (key.startsWith("$ACTION_")) continue;
      if (!required.includes(key) || fields.has(key)) return { valid: false };
      fields.set(key, value);
    }
    if (fields.size !== required.length) return { valid: false };
    const expectedSubject = fields.get("expected_subject")!;
    const username = fields.get("username")!;
    const reason = fields.get("reason")!;
    if (
      !staffSubjectPattern.test(expectedSubject) ||
      !staffUsernamePattern.test(username) ||
      (reason !== "staff_assignment" && reason !== "account_security")
    )
      return { valid: false };
    const base: LookupInput = { valid: true, expectedSubject, username, reason };
    if (!change) return base;
    const targetSubject = fields.get("target_subject")!;
    const desiredRole = fields.get("desired_role")!;
    const rawRevision = fields.get("revision")!;
    const revision = Number(rawRevision);
    if (
      !staffSubjectPattern.test(targetSubject) ||
      targetSubject === expectedSubject ||
      (desiredRole !== "customer" && desiredRole !== "admin") ||
      fields.get("confirm_change") !== "yes" ||
      !/^(0|[1-9][0-9]*)$(?![\s\S])/.test(rawRevision) ||
      !Number.isInteger(revision) ||
      revision >= 2147483647
    )
      return { valid: false };
    return { ...base, targetSubject, desiredRole, revision };
  } catch {
    return { valid: false };
  }
}

export function decodeStaffTarget(
  value: unknown,
): { valid: true; record: StaffTarget } | { valid: false } {
  try {
    if (
      value === null ||
      typeof value !== "object" ||
      Object.getPrototypeOf(value) !== Object.prototype
    )
      return { valid: false };
    const keys = Reflect.ownKeys(value);
    const expected = ["subject", "username", "role", "revision"];
    if (keys.length !== 4 || keys.some((key) => typeof key !== "string" || !expected.includes(key)))
      return { valid: false };
    const fields: Record<string, unknown> = {};
    for (const key of expected) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, "value")) return { valid: false };
      fields[key] = descriptor.value;
    }
    const { subject, username, role, revision } = fields;
    if (
      typeof subject !== "string" ||
      !staffSubjectPattern.test(subject) ||
      subject.length !== 36 ||
      typeof username !== "string" ||
      !staffUsernamePattern.test(username) ||
      username.length > 32 ||
      username.includes("\n") ||
      (role !== "customer" && role !== "admin") ||
      typeof revision !== "number" ||
      !Number.isInteger(revision) ||
      revision < 0 ||
      revision > 2147483647
    )
      return { valid: false };
    return { valid: true, record: { subject, username, role, revision } };
  } catch {
    return { valid: false };
  }
}
