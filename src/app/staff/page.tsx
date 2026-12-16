import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { getWorkPageState } from "@/modules/work/server";
import { StaffWorkspace } from "@/modules/work/workspace";
import { Schedule } from "@/modules/shifts/schedule";
import { StaffWorkspaceFocus } from "@/modules/work/workspace-focus";
import { SettingsPrivacy } from "@/modules/identity/components/settings-privacy";
import "@/app/workspaces.css";

export const metadata: Metadata = {
  title: "Staff workspace",
  robots: { index: false, follow: false },
};

async function StaffContent() {
  await connection();
  const state = await getWorkPageState();
  if (state.status === "guest") redirect("/login?next=/staff");
  if (state.status === "mfa_required") redirect("/account/security?next=/staff");
  if (state.status !== "ready" || state.entry.role !== "customer")
    return (
      <>
        <h1 id="identity-heading">Staff workspace unavailable.</h1>
        <p className="identity-description" role="alert">
          {state.status === "unavailable"
            ? state.message
            : "Staff workspace is not available to this account."}
        </p>
      </>
    );
  const employee = state.entry;
  async function checkAction() {
    "use server";
    const fresh = await getWorkPageState();
    return (
      fresh.status === "ready" &&
      fresh.entry.role === "customer" &&
      fresh.entry.subject === employee.subject &&
      fresh.entry.session === employee.session &&
      fresh.entry.grants.employment === employee.grants.employment
    );
  }
  return (
    <SettingsPrivacy verifyOnMount checkAction={checkAction}>
      <p className="eyebrow">Staff / Assignment</p>
      <h1 id="identity-heading">Your assignment</h1>
      <p className="identity-description">
        Your Staff access is active. Use your personal account to shop or review saved items.
      </p>
      <dl className="operations-session">
        <div>
          <dt>Account role</dt>
          <dd>{employee.role}</dd>
        </div>
        <div>
          <dt>Access</dt>
          <dd>Employment assignment</dd>
        </div>
        <div>
          <dt>Current session</dt>
          <dd>Authenticator verified</dd>
        </div>
      </dl>
      <Schedule
        actor={{ subject: employee.subject, role: "customer" }}
        employment={{ p_session: employee.session, p_generation: employee.grants.employment! }}
      />
    </SettingsPrivacy>
  );
}
export default function StaffPage() {
  return (
    <StaffWorkspace path="/staff">
      <Suspense fallback={<p role="status">Checking your assignment…</p>}>
        <StaffContent />
        <StaffWorkspaceFocus />
        <RouteMotionReady />
      </Suspense>
    </StaffWorkspace>
  );
}
