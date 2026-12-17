import { redirect } from "next/navigation";
import { readWorkspaceStaff } from "@/modules/staff/workspace.server";
import { SettingsPrivacy } from "@/modules/identity/components/settings-privacy";
import { mutateFulfillment, readFulfillment, snapshotVersion } from "./server";
import { FulfillmentPanel } from "./panel";
import { pageSize } from "./policy";
import { uuid } from "../orders/policy";
import Link from "next/link";

export async function FulfillmentContent({
  order = null,
  page = 0,
}: {
  order?: string | null;
  page?: number;
}) {
  if (order !== null && !uuid(order)) return <p role="alert">This order is unavailable.</p>;
  const staff = await readWorkspaceStaff();
  if (staff.status === "guest") redirect(`/login?next=/admin/orders${order ? `/${order}` : ""}`);
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status !== "ready")
    return <p role="alert">Order fulfillment is unavailable to this account.</p>;
  const result = await readFulfillment(page, order);
  if (!result || (order && result.data.tasks[0]?.orderId !== order))
    return <p role="alert">Order fulfillment is unavailable or not assigned to this account.</p>;
  const { data, proof } = result;
  const { subject } = staff.entry;
  const version = snapshotVersion(data);
  async function checkAction() {
    "use server";
    const current = await readFulfillment(page, order, proof);
    return current !== null && snapshotVersion(current.data) === version;
  }
  async function saveAction(form: FormData) {
    "use server";
    return mutateFulfillment(proof, subject, form);
  }
  return (
    <SettingsPrivacy
      key={`${subject}:${proof.p_session}:${proof.p_generation}:${order ?? page}`}
      verifyOnMount
      checkAction={checkAction}
    >
      <FulfillmentPanel
        data={data}
        saveAction={saveAction}
        owner={proof.p_generation === 0 ? subject : null}
      />
      {order ? (
        <Link href="/admin/orders" prefetch={false}>
          Back to order queue
        </Link>
      ) : (
        (page > 0 || data.report.orderCount > pageSize) && (
          <nav aria-label="Order pages" className="fulfillment-actions">
            {page > 0 && (
              <Link href={`/admin/orders?page=${page - 1}`} prefetch={false}>
                Newer orders
              </Link>
            )}
            <span>Page {page + 1}</span>
            {(page + 1) * pageSize < data.report.orderCount && (
              <Link href={`/admin/orders?page=${page + 1}`} prefetch={false}>
                Older orders
              </Link>
            )}
          </nav>
        )
      )}
    </SettingsPrivacy>
  );
}
