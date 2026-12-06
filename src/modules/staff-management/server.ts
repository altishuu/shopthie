import "server-only";
import { createIdentityClient } from "@/platform/supabase/server";
import { createStaffManagementTransport } from "./adapter";
import { readStaffManagementPage, staffManagementUnavailable } from "./service";
import type { StaffManagementPageState } from "./types";

export async function getStaffManagementPageState(): Promise<StaffManagementPageState> {
  try {
    return await readStaffManagementPage(
      createStaffManagementTransport(await createIdentityClient()),
    );
  } catch {
    return staffManagementUnavailable();
  }
}
