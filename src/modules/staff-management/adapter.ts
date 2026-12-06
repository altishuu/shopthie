import type { SupabaseClient } from "@supabase/supabase-js";
import { readRequestIdentity } from "../identity/session.ts";
import type { StaffManagementTransport } from "./service.ts";

/** One official user-scoped SSR client per request; no admin client or target table reads. */
export function createStaffManagementTransport(client: SupabaseClient): StaffManagementTransport {
  return {
    identity: () =>
      readRequestIdentity({
        verify: async () => {
          const verified = await client.auth.getClaims();
          if (verified.error) {
            if ([400, 401, 403].includes(verified.error.status ?? 0)) return null;
            throw new Error("Identity verification unavailable.");
          }
          const claims = verified.data?.claims;
          if (!claims || typeof claims.sub !== "string") return null;
          const current = await client.auth.getUser();
          if (current.error) {
            if ([400, 401, 403].includes(current.error.status ?? 0)) return null;
            throw new Error("Identity verification unavailable.");
          }
          if (!current.data.user) return null;
          return { user: current.data.user, claims: { sub: claims.sub, aal: claims.aal } };
        },
        actor: async () => {
          const result = await client.rpc("shopthie_actor_context");
          if (result.error) throw new Error("Authority read unavailable.");
          return result.data;
        },
      }),
    ready: async () => client.rpc("shopthie_staff_management_ready"),
    lookup: async ({ username, reason }) =>
      client.rpc("shopthie_staff_target_lookup", {
        p_username: username,
        p_reason: reason,
      }),
    change: async ({ targetSubject, username, desiredRole, revision, reason }) =>
      client.rpc("shopthie_staff_role_change", {
        p_target: targetSubject,
        p_username: username,
        p_role: desiredRole,
        p_revision: revision,
        p_reason: reason,
      }),
  };
}
