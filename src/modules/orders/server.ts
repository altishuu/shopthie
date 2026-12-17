import "server-only";
import { getCountry } from "@/modules/geography/catalog";
import { readClientIdentity } from "@/modules/identity/client-identity";
import { liveInventory, readStorefrontCatalog } from "@/modules/product-catalog/server";
import { createIdentityClient } from "@/platform/supabase/server";
import { record } from "@/modules/work/policy";
import { decodeOrders, validCommand, uuid, type OrderView, type OrderResult } from "./policy";

async function customer() {
  if (!ordersEnabled()) return "unavailable";
  const client = await createIdentityClient(true);
  const identity = await readClientIdentity(client);
  if (identity.status === "guest" || identity.status === "unavailable") return identity.status;
  if (identity.status !== "active" || identity.actor.role !== "customer") return "denied";
  return client;
}
export function ordersEnabled() {
  return liveInventory() && process.env.SHOPTHIE_ORDERS === "1";
}
export async function readOrders(): Promise<OrderView> {
  try {
    const client = await customer();
    if (typeof client === "string") return { status: client };
    const { data, error } = await client.rpc("shopthie_orders_read");
    const snapshot = !error && decodeOrders(data, getCountry);
    if (snapshot) return { status: "ready", snapshot };
  } catch {
    /* Closed on provider or decoder failure. */
  }
  return { status: "unavailable" };
}
export async function changeOrder(command: unknown): Promise<OrderResult> {
  try {
    if (!validCommand(command)) return "denied";
    const client = await customer();
    if (typeof client === "string") return "denied";
    if ("lines" in command && !(await readStorefrontCatalog())) return "unavailable";
    const { data, error } =
      "lines" in command
        ? await client.rpc("shopthie_order_place", {
            p_session: command.session,
            p_key: command.key,
            p_address: command.address,
            p_revision: command.revision,
            p_payment: command.payment,
            p_lines: command.lines,
          })
        : await client.rpc("shopthie_order_cancel", {
            p_session: command.session,
            p_id: command.id,
          });
    if (error) return error.code === "42501" ? "denied" : "unknown";
    if (record(data, ["id"]) && uuid(data.id)) return { id: data.id };
    if (
      data === "changed" ||
      data === "address_changed" ||
      data === "conflict" ||
      data === "unavailable"
    )
      return data;
  } catch {
    /* Never automatically repeat an uncertain write. */
  }
  return "unknown";
}
