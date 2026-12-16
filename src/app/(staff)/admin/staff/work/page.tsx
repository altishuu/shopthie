import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { WorkAssignmentManager } from "@/modules/work/components/work-assignment-manager";
import { changeWorkAssignmentAction, lookupWorkTargetAction } from "@/modules/work/actions";
import { readWorkspaceManagement } from "@/modules/staff/workspace.server";
import { checkStaffManagementSessionAction } from "@/modules/staff-management/actions";
import { SettingsPrivacy } from "@/modules/identity/components/settings-privacy";
import "@/app/staff-management.css";

export const metadata: Metadata = {
  title: "Work assignments",
  robots: { index: false, follow: false },
};
async function WorkAssignmentsContent() {
  await connection();
  const state = await readWorkspaceManagement();
  if (state.status === "guest") redirect("/login?next=/admin/staff/work");
  if (state.status === "mfa_required") redirect("/account/security");
  const subject = state.status === "ready" ? state.subject : null;
  async function checkAction() {
    "use server";
    const fresh = await checkStaffManagementSessionAction();
    return fresh.status === "ready" && fresh.subject === subject;
  }
  return (
    <>
      <p className="eyebrow">Operations / Owner access</p>
      <h1 id="identity-heading">Work assignments.</h1>
      {subject ? (
        <SettingsPrivacy verifyOnMount key={subject} checkAction={checkAction}>
          <WorkAssignmentManager
            subject={subject}
            lookupAction={lookupWorkTargetAction}
            changeAction={changeWorkAssignmentAction}
          />
        </SettingsPrivacy>
      ) : (
        <p role="alert">
          Work assignments are not available. Owners must verify their authenticator within the last
          five minutes.
        </p>
      )}
    </>
  );
}
export default function WorkAssignmentsPage() {
  return (
    <AdminWorkspace path="/admin/staff/work">
      <Suspense fallback={<p role="status">Checking assignment access…</p>}>
        <WorkAssignmentsContent />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
