import "server-only";
import { revalidatePath } from "next/cache";
import { createIdentityClient } from "@/platform/supabase/server";
import { liveInventory } from "@/modules/product-catalog/server";
import {
  readScopedCatalogAccess,
  readWorkspaceManagement,
  readWorkspaceStaff,
} from "@/modules/staff/workspace.server";
import { staffSubjectPattern } from "@/modules/staff-management/policy";
import { decodeProcurement, parseProcurementMutation } from "./policy";

async function authorize() {
  if (!liveInventory()) return null;
  const staff = await readWorkspaceStaff();
  if (staff.status !== "ready") return null;
  if (staff.entry.role === "admin") {
    const access = await readScopedCatalogAccess();
    if (!access?.grants.procurement || access.subject !== staff.entry.subject) return null;
    return { p_session: access.session, p_generation: access.grants.procurement };
  }
  const management = await readWorkspaceManagement();
  if (
    staff.entry.role === "owner" &&
    management.status === "ready" &&
    management.subject === staff.entry.subject
  ) {
    const { data, error } = await (await createIdentityClient()).auth.getClaims();
    const claims = data?.claims;
    if (
      !error &&
      claims?.sub === staff.entry.subject &&
      typeof claims.session_id === "string" &&
      staffSubjectPattern.test(claims.session_id)
    )
      return { p_session: claims.session_id, p_generation: 0 };
  }
  return null;
}
type Proof = NonNullable<Awaited<ReturnType<typeof authorize>>>;
function matches(current: Proof | null, expected: Proof) {
  return (
    current?.p_session === expected.p_session && current.p_generation === expected.p_generation
  );
}
export async function readProcurement(expected?: Proof) {
  try {
    const proof = await authorize();
    if (!proof || (expected && !matches(proof, expected))) return null;
    const { data, error } = await (
      await createIdentityClient()
    ).rpc("shopthie_procurement_editor", proof);
    const decoded = error ? null : decodeProcurement(data);
    return decoded && { data: decoded, proof };
  } catch {
    return null;
  }
}
export async function mutateProcurement(proof: Proof, form: FormData): Promise<string> {
  try {
    if (!matches(await authorize(), proof)) return "denied";
    const change = parseProcurementMutation(form);
    if (!change) return "invalid";
    const client = await createIdentityClient(true);
    const result =
      change.kind === "supplier"
        ? await client.rpc("shopthie_supplier_save", {
            ...proof,
            p_id: change.id,
            p_revision: change.revision,
            p_name: change.name,
            p_contact: change.contact,
            p_address: change.address,
            p_archived: change.archived,
          })
        : change.kind === "source"
          ? await client.rpc("shopthie_source_save", {
              ...proof,
              p_product_id: change.productId,
              p_variant_id: change.variantId,
              p_supplier_id: change.supplierId,
              p_revision: change.revision,
              p_supplier_sku: change.sku,
              p_cost_minor: change.cost,
              p_lead_days: change.leadDays,
              p_minimum: change.minimum,
            })
          : change.kind === "order"
            ? await client.rpc("shopthie_purchase_order_create", {
                ...proof,
                p_supplier_id: change.supplierId,
                p_reference: change.reference,
                p_lines: change.lines,
              })
            : await client.rpc("shopthie_purchase_order_receive", {
                ...proof,
                p_po_id: change.orderId,
                p_receipt_key: change.receiptKey,
                p_lines: change.lines,
              });
    if (result.error) return result.error.code === "42501" ? "denied" : "unavailable";
    const value = result.data;
    const status = typeof value === "string" ? value : value ? "saved" : "invalid";
    if (status === "saved") revalidatePath("/admin/procurement");
    return status;
  } catch {
    return "unavailable";
  }
}
