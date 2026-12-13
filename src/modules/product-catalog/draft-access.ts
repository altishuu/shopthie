import type { IdentityState } from "../identity/types.ts";

export type DraftAccess =
  | { status: "ready"; canPublish: boolean }
  | { status: "guest" | "mfa_required" | "denied" | "unavailable" };

/** Match a self-only live database authorization to independently verified identity. */
export async function readDraftAccess(
  identity: IdentityState,
  read: () => Promise<unknown>,
): Promise<DraftAccess> {
  if (
    identity.status === "guest" ||
    identity.status === "mfa_required" ||
    identity.status === "unavailable"
  )
    return { status: identity.status };
  if (identity.status !== "active" || identity.actor.status !== "active")
    return { status: "denied" };
  const { userId, role, aal, hasVerifiedMfa } = identity.actor;
  if (aal !== "aal2" || !hasVerifiedMfa)
    return { status: role === "customer" ? "denied" : "mfa_required" };
  try {
    const rows = await read();
    if (Array.isArray(rows) && rows.length === 0) return { status: "denied" };
    if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] || typeof rows[0] !== "object")
      return { status: "unavailable" };
    const row = rows[0] as Record<string, unknown>;
    const designation = role === "customer" ? "catalog_manager" : role;
    if (Object.keys(row).length !== 2 || row.user_id !== userId || row.designation !== designation)
      return { status: "unavailable" };
    return { status: "ready", canPublish: role === "owner" };
  } catch {
    return { status: "unavailable" };
  }
}
