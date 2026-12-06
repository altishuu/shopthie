"use server";
import { revalidatePath } from "next/cache";
import { createIdentityClient } from "@/platform/supabase/server";
import { createStaffManagementTransport } from "./adapter";
import {
  changeStaffRole,
  lookupStaffTarget,
  readStaffManagementPage,
  staffManagementFailure,
  staffManagementUnavailable,
} from "./service";
import type { StaffManagementPageState, StaffManagementResult } from "./types";

/** Self-only capability check: never repeats an audited target operation. */
export async function checkStaffManagementSessionAction(): Promise<StaffManagementPageState> {
  try {
    return await readStaffManagementPage(
      createStaffManagementTransport(await createIdentityClient(true)),
    );
  } catch {
    return staffManagementUnavailable();
  }
}

export async function lookupStaffTargetAction(form: FormData): Promise<StaffManagementResult> {
  try {
    return await lookupStaffTarget(
      createStaffManagementTransport(await createIdentityClient(true)),
      form,
    );
  } catch {
    return staffManagementFailure();
  }
}

export async function changeStaffRoleAction(form: FormData): Promise<StaffManagementResult> {
  let result: StaffManagementResult;
  try {
    result = await changeStaffRole(
      createStaffManagementTransport(await createIdentityClient(true)),
      form,
    );
  } catch {
    result = staffManagementFailure();
  }
  try {
    // Uncertainty may follow a committed change; invalidate without retrying.
    revalidatePath("/account", "layout");
    revalidatePath("/admin", "layout");
  } catch {
    return staffManagementFailure();
  }
  return result;
}
