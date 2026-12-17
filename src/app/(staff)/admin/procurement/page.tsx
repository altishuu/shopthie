import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff } from "@/modules/staff/workspace.server";
import { readProcurement, mutateProcurement } from "@/modules/procurement/server";
import { SettingsPrivacy } from "@/modules/identity/components/settings-privacy";
import { ProcurementPanel } from "@/modules/procurement/panel";

export const metadata: Metadata = {
  title: "Suppliers and receiving",
  robots: { index: false, follow: false },
};
async function Content() {
  const staff = await readWorkspaceStaff();
  if (staff.status === "guest") redirect("/login?next=/admin/procurement");
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status !== "ready")
    return <p role="alert">Procurement is not available to this account.</p>;
  const result = await readProcurement();
  if (!result) return <p role="alert">Procurement is unavailable. Reload to check access.</p>;
  const { data, proof } = result;
  async function checkAction() {
    "use server";
    return !!(await readProcurement(proof));
  }
  async function saveAction(form: FormData) {
    "use server";
    return mutateProcurement(proof, form);
  }
  return (
    <SettingsPrivacy
      key={`${staff.entry.subject}:${proof.p_session}:${proof.p_generation}`}
      verifyOnMount
      checkAction={checkAction}
    >
      <ProcurementPanel data={data} saveAction={saveAction} />
    </SettingsPrivacy>
  );
}
export default function ProcurementPage() {
  return (
    <AdminWorkspace path="/admin/procurement">
      <p className="eyebrow">Operations / Procurement</p>
      <h1 id="identity-heading">Suppliers and receiving</h1>
      <Suspense fallback={<p role="status">Checking procurement access…</p>}>
        <Content />
        <RouteMotionReady />
      </Suspense>
      <div className="identity-links">
        <Link href="/admin/products" prefetch={false}>
          Back to products
        </Link>
      </div>
    </AdminWorkspace>
  );
}
