import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceManagement } from "@/modules/staff/workspace.server";
import {
  checkStaffManagementSessionAction,
  lookupStaffTargetAction,
  changeStaffRoleAction,
} from "@/modules/staff-management/actions";
import { StaffManagementManager } from "@/modules/staff-management/components/staff-management-manager";
import "@/app/staff-management.css";

export const metadata: Metadata = {
  title: "Staff management",
  robots: { index: false, follow: false },
};

async function StaffManagementContent() {
  // Request-time read inside Suspense; the existing /admin proxy adds private/no-store.
  await connection();
  const state = await readWorkspaceManagement();
  if (state.status === "guest") redirect("/login");
  return (
    <>
      <p className="eyebrow">Operations / Owner access</p>
      <h1 id="identity-heading">Staff management.</h1>
      <p className="identity-description">
        Assign or remove Admin access by exact username. You cannot change your own role or transfer
        Owner access.
      </p>
      {state.status === "ready" && (
        <p className="identity-description">
          <Link className="identity-text-link" href="/admin/staff/work" prefetch={false}>
            Work assignments
          </Link>{" "}
          — manage Staff access and individual Admin permissions.
        </p>
      )}
      {state.status === "ready" ? (
        <StaffManagementManager
          key={state.subject}
          initial={state}
          checkAction={checkStaffManagementSessionAction}
          lookupAction={lookupStaffTargetAction}
          changeAction={changeStaffRoleAction}
        />
      ) : state.status === "mfa_required" ? (
        <p className="identity-description" role="alert">
          Verify your existing authenticator in account security, then return here. Owner staff
          management requires verification within 5 minutes. No verification or role change runs
          automatically.
        </p>
      ) : (
        <p className="identity-description" role="alert">
          Staff management is unavailable for your current session. Check account security or return
          to staff entry.
        </p>
      )}
    </>
  );
}

export default function StaffManagementPage() {
  return (
    <AdminWorkspace path="/admin/staff">
      <Suspense
        fallback={
          <>
            <h1 id="identity-heading">Checking staff access.</h1>
            <p className="identity-description" role="status">
              Checking your session securely…
            </p>
          </>
        }
      >
        <StaffManagementContent />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
