import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminOverviewTasks, AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff } from "@/modules/staff/workspace.server";

export const metadata: Metadata = {
  title: "Staff entry",
  robots: { index: false, follow: false },
};

async function StaffContent() {
  const state = await readWorkspaceStaff();
  if (state.status === "guest") redirect("/login");
  if (state.status === "mfa_required") redirect("/account/security");

  return (
    <>
      <p className="eyebrow">Staff access</p>
      <h1 id="identity-heading">Staff entry.</h1>
      {state.status === "ready" ? (
        <>
          <p className="identity-description">Your staff session and authenticator are verified.</p>
          <dl className="identity-details">
            <div>
              <dt>Current role</dt>
              <dd>{state.entry.role}</dd>
            </div>
          </dl>
          <p className="identity-description">
            Customer lookup and Customer application-access controls are available only when enabled
            for your current session. Separately authorized profile support may show a
            customer-supplied, unverified phone after an explicit audited request from a selected
            Customer lookup. Restricted operational audit history is separately gated. Private
            addresses, email and target MFA tools remain unavailable. Owner-only Admin access
            management is separately gated and requires recent authenticator verification.
          </p>
          <AdminOverviewTasks />
        </>
      ) : (
        <p className="identity-description" role="alert">
          {state.message}
        </p>
      )}
    </>
  );
}

export default function StaffPage() {
  return (
    <AdminWorkspace path="/admin">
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
        <StaffContent />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
