import "server-only";
import { createIdentityClient } from "@/platform/supabase/server";
import { readClientIdentity } from "./client-identity";
import type { IdentityState } from "./types";

/** No module/global session cache; verified identity + current DB membership on every private read. */
export async function getIdentity(): Promise<IdentityState> {
  try {
    return readClientIdentity(await createIdentityClient());
  } catch {
    return {
      status: "unavailable",
      message: "Account access is temporarily unavailable. Please try again.",
    };
  }
}
