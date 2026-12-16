import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff } from "@/modules/staff/workspace.server";
import { Schedule } from "@/modules/shifts/schedule";

export const metadata: Metadata = {
  title: "Shift calendar",
  robots: { index: false, follow: false },
};
async function Content() {
  await connection();
  const state = await readWorkspaceStaff();
  if (state.status === "guest") redirect("/login?next=/admin/shifts");
  if (state.status === "mfa_required") redirect("/account/security");
  return (
    <>
      <p className="eyebrow">Operations / Team</p>
      <h1 id="identity-heading">Shift calendar</h1>
      {state.status === "ready" ? (
        <Schedule actor={state.entry} />
      ) : (
        <p role="alert">Shift calendar is not available to this account.</p>
      )}
    </>
  );
}
export default function ShiftsPage() {
  return (
    <AdminWorkspace path="/admin/shifts">
      <Suspense fallback={<p role="status">Checking scheduling access…</p>}>
        <Content />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
