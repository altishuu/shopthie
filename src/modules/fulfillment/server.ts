import "server-only";
import { revalidatePath } from "next/cache";
import { createIdentityClient } from "@/platform/supabase/server";
import { ordersEnabled } from "@/modules/orders/server";
import { getStaffPageState } from "@/modules/staff/server";
import { getWorkPageState } from "@/modules/work/server";
import { lookupWorkTargetAction } from "@/modules/work/actions";
import { staffSubjectPattern } from "@/modules/staff-management/policy";
import {
  decodeFulfillment,
  parseFulfillmentMutation,
  type FulfillmentProof,
  type FulfillmentSnapshot,
} from "./policy";

async function authorize(): Promise<FulfillmentProof | null> {
  if (!ordersEnabled()) return null;
  const staff = await getStaffPageState();
  if (staff.status !== "ready") return null;
  if (staff.entry.role === "admin") {
    const work = await getWorkPageState();
    if (
      work.status !== "ready" ||
      work.entry.role !== "admin" ||
      work.entry.subject !== staff.entry.subject ||
      !work.entry.grants.fulfillment
    )
      return null;
    return { p_session: work.entry.session, p_generation: work.entry.grants.fulfillment };
  }
  if (staff.entry.role !== "owner") return null;
  const { data, error } = await (await createIdentityClient()).auth.getClaims();
  const session = data?.claims?.session_id;
  if (
    error ||
    data?.claims?.sub !== staff.entry.subject ||
    typeof session !== "string" ||
    !staffSubjectPattern.test(session)
  )
    return null;
  return { p_session: session, p_generation: 0 };
}

type Proof = NonNullable<Awaited<ReturnType<typeof authorize>>>;
function sameProof(a: Proof | null, b: Proof) {
  return a?.p_session === b.p_session && a.p_generation === b.p_generation;
}
export async function readFulfillment(
  page: number,
  order: string | null,
  expected?: Proof,
): Promise<{
  data: FulfillmentSnapshot;
  proof: Proof;
} | null> {
  try {
    const proof = await authorize();
    if (!proof || (expected && !sameProof(proof, expected))) return null;
    const result = await (
      await createIdentityClient()
    ).rpc("shopthie_fulfillment_read", { ...proof, p_page: page, p_order: order });
    const data = result.error ? null : decodeFulfillment(result.data);
    return data && data.session === proof.p_session ? { data, proof } : null;
  } catch {
    return null;
  }
}
// Retained views must renew the exact visible assignments, not just the grant.
export function snapshotVersion(data: FulfillmentSnapshot) {
  return JSON.stringify([data.tasks.map((task) => [task.id, task.revision]), data.report]);
}
export async function mutateFulfillment(
  proof: Proof,
  subject: string,
  form: FormData,
): Promise<string> {
  try {
    if (!sameProof(await authorize(), proof)) return "denied";
    const change = parseFulfillmentMutation(form);
    if (!change) return "invalid";
    const client = await createIdentityClient(true);
    let target: string | null = null;
    let generation = 0;
    if (change.kind === "claim") {
      if (proof.p_generation !== 0) return "denied";
      if (change.username) {
        const lookup = new FormData();
        lookup.set("username", change.username);
        lookup.set("expected_subject", subject);
        lookup.set("reason", "staff_assignment");
        const { record } = await lookupWorkTargetAction(lookup);
        if (record?.role !== "admin" || !record.grants.fulfillment?.granted) return "ineligible";
        target = record.subject;
        generation = record.grants.fulfillment.generation;
      }
    }
    const result =
      change.kind === "claim"
        ? await client.rpc("shopthie_fulfillment_claim", {
            ...proof,
            p_task: change.task,
            p_key: change.key,
            p_revision: change.revision,
            p_target: target,
            p_target_generation: generation,
          })
        : change.kind === "transition"
          ? await client.rpc("shopthie_fulfillment_transition", {
              ...proof,
              p_order: change.order,
              p_task: change.task,
              p_next: change.next,
              p_key: change.key,
            })
          : change.kind === "collect"
            ? await client.rpc("shopthie_fulfillment_collect", {
                ...proof,
                p_order: change.order,
                p_task: change.task,
                p_key: change.key,
              })
            : await client.rpc("shopthie_order_return_refund", {
                ...proof,
                p_order: change.order,
                p_task: change.task,
                p_key: change.key,
              });
    if (result.error) return result.error.code === "42501" ? "denied" : "unavailable";
    if (result.data === "invalid") return "invalid";
    if (result.data === "conflict") return "conflict";
    if (result.data === "unavailable") return "unavailable";
    if (result.data && typeof result.data === "object" && "id" in result.data) {
      revalidatePath("/admin/orders", "layout");
      return "saved";
    }
    return "unavailable";
  } catch {
    return "unavailable";
  }
}
