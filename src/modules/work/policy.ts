import { identityFromVerifiedData } from "../identity/policy.ts";
import { hasVerifiedTotpFactor } from "../identity/mfa/factors.ts";
import type { ProviderUser, VerifiedIdentityClaims } from "../identity/types.ts";
import { staffSubjectPattern } from "../staff-management/policy.ts";

export const adminScopes = [
  "copy",
  "pricing",
  "publish",
  "inventory",
  "procurement",
  "scheduling",
  "fulfillment",
] as const;
export type Scope = "employment" | (typeof adminScopes)[number];
export type WorkAccess = {
  subject: string;
  role: "customer" | "admin";
  session: string;
  grants: Partial<Record<Scope, number>>;
};

export function validScope(role: unknown, scope: string): scope is Scope {
  return role === "customer"
    ? scope === "employment"
    : role === "admin" && adminScopes.some((s) => s === scope);
}
export function record(value: unknown, keys?: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype)
    return false;
  const actual = Reflect.ownKeys(value);
  return (
    (!keys || actual.length === keys.length) &&
    actual.every(
      (k) =>
        typeof k === "string" &&
        (!keys || keys.includes(k)) &&
        Object.hasOwn(Object.getOwnPropertyDescriptor(value, k)!, "value"),
    )
  );
}
export function revision(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

// A Customer's ordinary session can be active with no TOTP. Work requires the
// specific verified factor bound to this live, verified AAL2 session.
export function decodeAccess(
  user: ProviderUser,
  claims: VerifiedIdentityClaims & { session_id?: unknown },
  rows: unknown,
  raw: unknown,
): WorkAccess | null {
  const identity = identityFromVerifiedData(user, claims, rows);
  if (
    identity.status !== "active" ||
    identity.actor.aal !== "aal2" ||
    !identity.actor.hasVerifiedMfa ||
    !record(raw, ["subject", "role", "session", "factor", "grants"]) ||
    raw.subject !== identity.actor.userId ||
    (raw.role !== "customer" && raw.role !== "admin") ||
    raw.role !== identity.actor.role ||
    typeof raw.session !== "string" ||
    !staffSubjectPattern.test(raw.session) ||
    raw.session !== claims.session_id ||
    !Array.isArray(user.factors) ||
    !hasVerifiedTotpFactor(user.factors) ||
    !user.factors.some(
      (f) => f.id === raw.factor && f.status === "verified" && f.factor_type === "totp",
    ) ||
    !record(raw.grants) ||
    !Object.keys(raw.grants).length
  )
    return null;
  const grants: WorkAccess["grants"] = {};
  for (const [scope, generation] of Object.entries(raw.grants)) {
    if (!validScope(raw.role, scope) || !revision(generation) || !generation) return null;
    grants[scope] = generation;
  }
  return { subject: identity.actor.userId, role: raw.role, session: raw.session, grants };
}
