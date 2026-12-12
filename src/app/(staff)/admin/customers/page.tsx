import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceLookup } from "@/modules/staff/workspace.server";
import { CustomerLookupManager } from "@/modules/customer-lookup/components/customer-lookup-manager";
import { getCustomerStatusPageState } from "@/modules/customer-status/server";
import { getProfileSupportPageState } from "@/modules/profile-support/server";
import "@/app/staff.css";
import "@/app/profile-support.css";

export const metadata: Metadata = {
  title: "Customer lookup",
  robots: { index: false, follow: false },
};

async function CustomerLookupContent() {
  const state = await readWorkspaceLookup();
  if (state.status === "guest") redirect("/login");
  if (state.status === "mfa_required") redirect("/account/security");
  const statusState =
    state.status === "ready" ? await getCustomerStatusPageState().catch(() => null) : null;
  const statusEnabled =
    state.status === "ready" &&
    statusState?.status === "ready" &&
    statusState.subject === state.subject;
  const profileState =
    state.status === "ready" ? await getProfileSupportPageState().catch(() => null) : null;
  const profileSupportEnabled =
    state.status === "ready" &&
    profileState?.status === "ready" &&
    profileState.subject === state.subject;
  return (
    <>
      <p className="eyebrow">Staff access</p>
      <h1 id="identity-heading">Customer lookup.</h1>
      <p className="identity-description">
        Each submitted lookup is audited. Search only by exact username. Authorized staff may also
        check and change Customer application access. Separately authorized profile support may show
        a customer-supplied, unverified phone after an explicit audited request. Private addresses,
        email, roles and MFA tools remain unavailable here.
      </p>
      {state.status === "ready" ? (
        <CustomerLookupManager
          key={state.subject}
          subject={state.subject}
          statusEnabled={statusEnabled}
          profileSupportEnabled={profileSupportEnabled}
        />
      ) : (
        <p className="identity-description" role="alert">
          {state.message}
        </p>
      )}
    </>
  );
}

export default function CustomerLookupPage() {
  return (
    <AdminWorkspace path="/admin/customers">
      <Suspense
        fallback={
          <>
            <h1 id="identity-heading">Checking lookup access.</h1>
            <p className="identity-description" role="status">
              Checking your session securely…
            </p>
          </>
        }
      >
        <CustomerLookupContent />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
