import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminOverviewTasks, AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff } from "@/modules/staff/workspace.server";

export const metadata: Metadata = {
  title: "Operations dashboard",
  robots: { index: false, follow: false },
};

async function StaffContent() {
  const state = await readWorkspaceStaff();
  if (state.status === "guest") redirect("/login");
  if (state.status === "mfa_required") redirect("/account/security");

  return (
    <>
      <p className="eyebrow">Operations / Overview</p>
      <h1 id="identity-heading">Operations dashboard</h1>
      {state.status === "ready" ? (
        <>
          <p className="identity-description">Open a tool to work on the catalog, customer requests, or access. Tools appear only when they’re available to your session.</p>
          <dl className="operations-session">
            <div>
              <dt>Current role</dt>
              <dd>{state.entry.role}</dd>
            </div>
            <div>
              <dt>Session</dt>
              <dd>Authenticator verified</dd>
            </div>
          </dl>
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
