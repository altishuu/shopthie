import type { SupabaseClient } from "@supabase/supabase-js";
import { createStaffManagementTransport } from "../staff-management/adapter";
import type { ProviderUser } from "../identity/types";
import type { WorkAccessTransport, WorkManagementTransport, WorkVerified } from "./service";

async function verify(client: SupabaseClient): Promise<WorkVerified | null> {
  const claimsResult = await client.auth.getClaims();
  if (claimsResult.error) {
    if ([400, 401, 403].includes(claimsResult.error.status ?? 0)) return null;
    throw new Error("Identity verification unavailable.");
  }
  const claims = claimsResult.data?.claims;
  if (!claims || typeof claims.sub !== "string") return null;
  const current = await client.auth.getUser();
  if (current.error) {
    if ([400, 401, 403].includes(current.error.status ?? 0)) return null;
    throw new Error("Identity verification unavailable.");
  }
  if (!current.data.user) return null;
  return {
    user: current.data.user as ProviderUser,
    claims: claims as WorkVerified["claims"],
  };
}

export function createWorkAccessTransport(client: SupabaseClient): WorkAccessTransport {
  return {
    verify: () => verify(client),
    actor: async () => {
      const result = await client.rpc("shopthie_actor_context");
      if (result.error) throw new Error("Authority read unavailable.");
      return result.data;
    },
    access: async () => client.rpc("shopthie_work_access"),
  };
}

export function createWorkManagementTransport(client: SupabaseClient): WorkManagementTransport {
  const { identity, ready } = createStaffManagementTransport(client);
  return {
    identity,
    ready,
    target: async ({ username, reason }) =>
      client.rpc("shopthie_work_target", { p_username: username, p_reason: reason }),
    change: async ({
      targetSubject,
      username,
      scope,
      grant,
      revision,
      statusRevision,
      generation,
      reason,
    }) =>
      client.rpc("shopthie_work_change", {
        p_target: targetSubject,
        p_username: username,
        p_scope: scope,
        p_grant: grant,
        p_revision: revision,
        p_status_revision: statusRevision,
        p_generation: generation,
        p_reason: reason,
      }),
  };
}
