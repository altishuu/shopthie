import "server-only";
import { createIdentityClient } from "@/platform/supabase/server";
import { createWorkAccessTransport } from "./adapter";
import { readWorkAccess, unavailable } from "./service";
import type { WorkPageState } from "./types";

export async function getWorkPageState(): Promise<WorkPageState> {
  try {
    return await readWorkAccess(createWorkAccessTransport(await createIdentityClient()));
  } catch {
    return unavailable();
  }
}
