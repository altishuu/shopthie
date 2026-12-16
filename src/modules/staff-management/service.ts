import { authorize } from "../access/permissions.ts";
import type { IdentityState } from "../identity/types.ts";
import { resolveBackendModules } from "../registry.ts";
import { decodeStaffTarget, staffSubjectPattern, validateStaffInput } from "./policy.ts";
import type {
  StaffManagementPageState,
  StaffManagementResult,
  StaffReason,
  StaffTarget,
} from "./types.ts";

export type StaffRpcResult = { data: unknown; error: unknown | null };
export type StaffManagementTransport = {
  identity(): Promise<IdentityState>;
  ready(): Promise<StaffRpcResult>;
  lookup(input: { username: string; reason: StaffReason }): Promise<StaffRpcResult>;
  change(input: {
    targetSubject: string;
    username: string;
    desiredRole: StaffTarget["role"];
    revision: number;
    reason: StaffReason;
  }): Promise<StaffRpcResult>;
  enabledModules?: readonly string[];
};
const modules = ["profiles", "staff"] as const;
type ReadinessTransport = Pick<StaffManagementTransport, "identity" | "ready" | "enabledModules">;
function eligible(identity: IdentityState, port: ReadinessTransport): boolean {
  if (
    identity.status !== "active" ||
    identity.actor.role !== "owner" ||
    typeof identity.actor.userId !== "string" ||
    !staffSubjectPattern.test(identity.actor.userId)
  )
    return false;
  try {
    return (
      resolveBackendModules(port.enabledModules ?? modules).includes("staff") &&
      authorize(
        identity.actor,
        { permission: "staff.enter", resourceOwnerId: identity.actor.userId },
        port.enabledModules ?? modules,
      ).allowed
    );
  } catch {
    return false;
  }
}
export function staffManagementUnavailable(): StaffManagementPageState {
  return {
    status: "unavailable",
    message: "Staff management is temporarily unavailable. Reload before continuing.",
  };
}
export async function readStaffManagementPage(
  port: ReadinessTransport,
): Promise<StaffManagementPageState> {
  try {
    const identity = await port.identity();
    if (identity.status === "guest" || identity.status === "mfa_required")
      return { status: identity.status };
    if (identity.status === "unavailable") return staffManagementUnavailable();
    const denied: StaffManagementPageState = {
      status: "denied",
      message: "Staff management is not available to this account.",
    };
    if (!eligible(identity, port) || identity.status !== "active") return denied;
    const result = await port.ready();
    if (result.error !== null) return staffManagementUnavailable();
    if (result.data === false) return denied;
    if (result.data !== true) return staffManagementUnavailable();
    return { status: "ready", subject: identity.actor.userId };
  } catch {
    return staffManagementUnavailable();
  }
}

export function staffManagementFailure(): StaffManagementResult {
  return {
    status: "error",
    message:
      "The staff operation could not be confirmed. Perform a fresh username lookup before continuing.",
    record: null,
  };
}
export async function lookupStaffTarget(
  port: StaffManagementTransport,
  form: FormData,
): Promise<StaffManagementResult> {
  try {
    const input = validateStaffInput(form, false);
    if (!input.valid) return staffManagementFailure();
    const identity = await port.identity();
    if (
      !eligible(identity, port) ||
      identity.status !== "active" ||
      identity.actor.userId !== input.expectedSubject
    )
      return staffManagementFailure();
    const ready = await port.ready();
    if (ready.error !== null || ready.data !== true) return staffManagementFailure();
    const result = await port.lookup({ username: input.username, reason: input.reason });
    if (result.error !== null) return staffManagementFailure();
    if (result.data === null)
      return {
        status: "not_found",
        message: "No eligible staff assignment target was found.",
        record: null,
      };
    const decoded = decodeStaffTarget(result.data);
    if (
      !decoded.valid ||
      decoded.record.subject === identity.actor.userId ||
      decoded.record.username.toLowerCase() !== input.username.toLowerCase()
    )
      return staffManagementFailure();
    // Only actual facts returned by the audited native lookup inform this pure policy.
    const access = authorize(
      identity.actor,
      {
        permission: "staff.manage",
        resourceOwnerId: decoded.record.subject,
        targetRole: decoded.record.role,
        desiredRole: decoded.record.role === "customer" ? "admin" : "customer",
        supportReason: input.reason,
      },
      port.enabledModules ?? modules,
    );
    if (!access.allowed || !access.requiresAudit) return staffManagementFailure();
    return {
      status: "ready",
      message: "Staff assignment target checked and audited.",
      record: decoded.record,
    };
  } catch {
    return staffManagementFailure();
  }
}

export async function changeStaffRole(
  port: StaffManagementTransport,
  form: FormData,
): Promise<StaffManagementResult> {
  try {
    const input = validateStaffInput(form, true);
    if (!input.valid) return staffManagementFailure();
    const identity = await port.identity();
    if (
      !eligible(identity, port) ||
      identity.status !== "active" ||
      identity.actor.userId !== input.expectedSubject
    )
      return staffManagementFailure();
    const ready = await port.ready();
    if (ready.error !== null || ready.data !== true) return staffManagementFailure();
    // No invented current target role and no hidden audited reread: native RPC
    // owns current target eligibility, locked authorization and atomic CAS/audit.
    const result = await port.change({
      targetSubject: input.targetSubject,
      username: input.username,
      desiredRole: input.desiredRole,
      revision: input.revision,
      reason: input.reason,
    });
    if (result.error !== null) {
      const error = result.error;
      if (
        error !== null &&
        typeof error === "object" &&
        Object.getOwnPropertyDescriptor(error, "code")?.value === "P0001" &&
        Object.getOwnPropertyDescriptor(error, "message")?.value === "staff_management_conflict"
      )
        return {
          status: "conflict",
          message: "Staff assignment changed. Perform a fresh username lookup before continuing.",
          record: null,
        };
      return staffManagementFailure();
    }
    const saved = decodeStaffTarget(result.data);
    if (
      !saved.valid ||
      saved.record.subject !== input.targetSubject ||
      saved.record.username !== input.username ||
      saved.record.role !== input.desiredRole ||
      saved.record.revision !== input.revision + 1
    )
      return staffManagementFailure();
    return {
      status: "success",
      message:
        "Staff assignment updated and audited. Provider sessions and account security were not changed.",
      record: saved.record,
    };
  } catch {
    return staffManagementFailure();
  }
}
