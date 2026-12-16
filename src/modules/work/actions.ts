"use server";

import { revalidatePath } from "next/cache";
import { createIdentityClient } from "@/platform/supabase/server";
import { createWorkManagementTransport } from "./adapter";
import { changeWorkAssignment, lookupWorkTarget, managementFailure } from "./service";

export async function lookupWorkTargetAction(form: FormData) {
  try {
    return await lookupWorkTarget(
      createWorkManagementTransport(await createIdentityClient(true)),
      form,
    );
  } catch {
    return managementFailure();
  }
}
export async function changeWorkAssignmentAction(form: FormData) {
  try {
    const result = await changeWorkAssignment(
      createWorkManagementTransport(await createIdentityClient(true)),
      form,
    );
    revalidatePath("/account", "layout");
    revalidatePath("/admin", "layout");
    revalidatePath("/staff");
    return result;
  } catch {
    return managementFailure();
  }
}
