import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { logoutAction } from "@/modules/identity/actions";
import { IdentityShell } from "@/modules/identity/components/identity-shell";
import { getStaffManagementPageState } from "@/modules/staff-management/server";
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
  const state = await getStaffManagementPageState();
  if (state.status === "guest") redirect("/login");
  return (
    <>
      <p className="eyebrow">Owner-only staff access</p>
      <h1 id="identity-heading">Staff management.</h1>
      <p className="identity-description">
        Look up an exact username to review and explicitly change Customer or Admin application
        access. Owner access cannot be assigned, removed or transferred here.
      </p>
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
      <nav className="identity-links" aria-label="Your staff session">
        <Link href="/admin" prefetch={false}>
          Staff entry
        </Link>
        <Link href="/account" prefetch={false}>
          Your account
        </Link>
        <Link href="/account/security" prefetch={false}>
          Account security
        </Link>
      </nav>
      <form className="identity-form" action={logoutAction}>
        <button className="identity-button" type="submit">
          Sign out
        </button>
      </form>
    </>
  );
}

export default function StaffManagementPage() {
  return (
    <IdentityShell>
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
      </Suspense>
    </IdentityShell>
  );
}
