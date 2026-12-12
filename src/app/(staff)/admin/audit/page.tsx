import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceAudit } from "@/modules/staff/workspace.server";
import { AuditHistoryManager } from "@/modules/audit-view/components/audit-history-manager";
import "@/app/audit.css";

export const metadata: Metadata = {
  title: "Operational audit history",
  robots: { index: false, follow: false },
};

async function AuditContent() {
  const state = await readWorkspaceAudit();
  if (state.status === "guest") redirect("/login");
  if (state.status === "mfa_required") redirect("/account/security");
  return (
    <>
      <p className="eyebrow">Staff access</p>
      <h1 id="identity-heading">Operational audit history.</h1>
      <p className="identity-description">
        Supported Customer lookup, application-access and profile-support operations only. This is
        not a complete security or compliance log. Events are loaded only when you ask, in pages of
        up to 20.
      </p>
      {state.status === "ready" ? (
        <AuditHistoryManager
          key={`${state.subject}:${state.scope}`}
          subject={state.subject}
          scope={state.scope}
        />
      ) : (
        <p className="identity-description" role="alert">
          Audit history is unavailable for your current session. Check your account security or
          return to staff entry.
        </p>
      )}
    </>
  );
}

export default function AuditPage() {
  return (
    <AdminWorkspace path="/admin/audit">
      <Suspense
        fallback={
          <>
            <h1 id="identity-heading">Checking audit access.</h1>
            <p className="identity-description" role="status">
              Checking your session securely…
            </p>
          </>
        }
      >
        <AuditContent />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
