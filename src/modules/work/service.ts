import { identityFromVerifiedData } from "../identity/policy.ts";
import type { ProviderUser, VerifiedIdentityClaims } from "../identity/types.ts";
import {
  decodeStaffTarget,
  staffSubjectPattern,
  validateStaffInput,
} from "../staff-management/policy.ts";
import {
  readStaffManagementPage,
  type StaffManagementTransport,
  type StaffRpcResult,
} from "../staff-management/service.ts";
import type { StaffReason } from "../staff-management/types.ts";
import { decodeAccess, record, revision, validScope, type Scope } from "./policy.ts";
import type { WorkManagementResult, WorkPageState, WorkTarget } from "./types.ts";

export type WorkVerified = {
  user: ProviderUser;
  claims: VerifiedIdentityClaims & { session_id?: unknown };
};
export type WorkAccessTransport = {
  verify(): Promise<WorkVerified | null>;
  actor(): Promise<unknown>;
  access(): Promise<StaffRpcResult>;
};
export type WorkManagementTransport = Pick<
  StaffManagementTransport,
  "identity" | "ready" | "enabledModules"
> & {
  target(input: { username: string; reason: StaffReason }): Promise<StaffRpcResult>;
  change(input: {
    targetSubject: string;
    username: string;
    scope: Scope;
    grant: boolean;
    revision: number;
    statusRevision: number;
    generation: number;
    reason: StaffReason;
  }): Promise<StaffRpcResult>;
};

export function unavailable(): WorkPageState {
  return {
    status: "unavailable",
    message: "Staff workspace is temporarily unavailable. Try again later.",
  };
}
export async function readWorkAccess(port: WorkAccessTransport): Promise<WorkPageState> {
  const denied = {
    status: "denied",
    message: "Staff workspace is not available to this account.",
  } as const;
  try {
    const verified = await port.verify();
    if (!verified) return { status: "guest" };
    const rows = await port.actor();
    const identity = identityFromVerifiedData(verified.user, verified.claims, rows);
    if (identity.status === "guest" || identity.status === "mfa_required") return identity;
    if (identity.status === "unavailable") return unavailable();
    if (
      identity.status !== "active" ||
      identity.actor.role === "owner" ||
      identity.actor.aal !== "aal2"
    )
      return denied;
    const result = await port.access();
    if (result.error !== null) return unavailable();
    const entry = decodeAccess(verified.user, verified.claims, rows, result.data);
    return entry ? { status: "ready", entry } : denied;
  } catch {
    return unavailable();
  }
}

export function managementFailure(): WorkManagementResult {
  return {
    status: "error",
    message: "The assignment could not be confirmed. Perform a fresh lookup before continuing.",
    record: null,
  };
}
function decodeTarget(raw: unknown): WorkTarget | null {
  if (
    !record(raw, ["subject", "username", "role", "revision", "status_revision", "grants"]) ||
    !revision(raw.status_revision) ||
    !record(raw.grants)
  )
    return null;
  const { subject, username, role, revision: version } = raw;
  const target = decodeStaffTarget({ subject, username, role, revision: version });
  if (!target.valid) return null;
  const grants: WorkTarget["grants"] = {};
  for (const [scope, value] of Object.entries(raw.grants)) {
    if (
      !validScope(role, scope) ||
      !record(value, ["generation", "granted"]) ||
      !revision(value.generation) ||
      !value.generation ||
      typeof value.granted !== "boolean"
    )
      return null;
    grants[scope] = { generation: value.generation, granted: value.granted };
  }
  return { ...target.record, statusRevision: raw.status_revision, grants };
}

export async function lookupWorkTarget(
  port: WorkManagementTransport,
  form: FormData,
): Promise<WorkManagementResult> {
  try {
    const input = validateStaffInput(form, false);
    if (!input.valid) return managementFailure();
    const state = await readStaffManagementPage(port);
    if (state.status !== "ready" || state.subject !== input.expectedSubject)
      return managementFailure();
    const result = await port.target(input);
    if (result.error !== null) return managementFailure();
    if (result.data === null)
      return {
        status: "not_found",
        message: "No eligible assignment target was found.",
        record: null,
      };
    const target = decodeTarget(result.data);
    if (
      !target ||
      target.subject === state.subject ||
      target.username.toLowerCase() !== input.username.toLowerCase()
    )
      return managementFailure();
    return { status: "ready", message: "Assignment target checked and audited.", record: target };
  } catch {
    return managementFailure();
  }
}

export async function changeWorkAssignment(
  port: WorkManagementTransport,
  form: FormData,
): Promise<WorkManagementResult> {
  try {
    const lookup = new FormData();
    const change = new Map<string, string>();
    const keys = [
      "target_subject",
      "scope",
      "grant",
      "revision",
      "status_revision",
      "generation",
      "confirm_change",
    ];
    for (const [key, value] of form.entries()) {
      if (!keys.includes(key)) lookup.append(key, value);
      else if (typeof value !== "string" || change.has(key)) return managementFailure();
      else change.set(key, value);
    }
    const input = validateStaffInput(lookup, false);
    const targetSubject = change.get("target_subject");
    const scope = change.get("scope");
    const grant = change.get("grant");
    function version(key: string) {
      const text = change.get(key) ?? "";
      return /^(0|[1-9][0-9]{0,9})$/.test(text) ? Number(text) : null;
    }
    const roleRevision = version("revision"),
      statusRevision = version("status_revision"),
      generation = version("generation");
    if (
      !input.valid ||
      !targetSubject ||
      !staffSubjectPattern.test(targetSubject) ||
      targetSubject === input.expectedSubject ||
      !scope ||
      (!validScope("customer", scope) && !validScope("admin", scope)) ||
      (grant !== "true" && grant !== "false") ||
      !revision(roleRevision) ||
      !revision(statusRevision) ||
      !revision(generation) ||
      generation >= 2147483647 ||
      change.get("confirm_change") !== "yes"
    )
      return managementFailure();
    const state = await readStaffManagementPage(port);
    if (state.status !== "ready" || state.subject !== input.expectedSubject)
      return managementFailure();
    const result = await port.change({
      targetSubject,
      username: input.username,
      reason: input.reason,
      scope,
      grant: grant === "true",
      revision: roleRevision,
      statusRevision,
      generation,
    });
    if (result.error !== null || result.data !== generation + 1) return managementFailure();
    // Never fabricate a new target projection from only the changed generation.
    return { status: "success", message: "Assignment updated and audited.", record: null };
  } catch {
    return managementFailure();
  }
}
