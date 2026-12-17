import { record, revision } from "../work/policy.ts";
import { staffSubjectPattern, staffUsernamePattern } from "../staff-management/policy.ts";
import { validOrderLines, type OrderLine, type OrderStatus } from "../orders/policy.ts";
import { safeInteger, validText, MAX_PRICE_MINOR } from "../product-catalog/service.ts";

export type FulfillmentStatus =
  | "open"
  | "assigned"
  | "placed"
  | "processing"
  | "packed"
  | "out_for_delivery"
  | "delivered"
  | "cancelled"
  | "returned";
export type FulfillmentTransaction = {
  id: string;
  kind: "sale" | "collection" | "cancellation" | "return" | "refund";
  amountMinor: number;
  payment: "pay_on_delivery";
  createdAt: string;
};
export type FulfillmentTask = {
  id: string;
  orderId: string;
  assignedTo: string | null;
  status: FulfillmentStatus;
  revision: number;
  placedAt: string;
  customerStatus: OrderStatus;
  delivery: Delivery;
  lines: OrderLine[];
  totalMinor: number;
  payment: "pay_on_delivery";
  transactions: FulfillmentTransaction[];
};
export type FulfillmentReport = {
  salesMinor: number;
  collectedMinor: number;
  cancelledMinor: number;
  returnedMinor: number;
  refundedMinor: number;
  orderCount: number;
};
export type FulfillmentSnapshot = {
  session: string;
  tasks: FulfillmentTask[];
  report: FulfillmentReport;
};
export type FulfillmentProof = { p_session: string; p_generation: number };

const statuses: FulfillmentStatus[] = [
  "open",
  "assigned",
  "placed",
  "processing",
  "packed",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "returned",
];
function uuid(value: unknown): value is string {
  return typeof value === "string" && staffSubjectPattern.test(value);
}
function isoDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
type Delivery = {
  recipient: string;
  line1: string;
  line2: string | null;
  locality: string | null;
  postal_code: string | null;
  country_code: string;
  subdivision_code: string | null;
  subdivision_text: string | null;
};
const maxOrderMinor = MAX_PRICE_MINOR * 100 * 5;
const keyPattern = /^[A-Za-z0-9_.:-]{1,120}$(?![\s\S])/;
export const pageSize = 25;
function delivery(value: unknown): value is Delivery {
  return (
    record(value, [
      "recipient",
      "line1",
      "line2",
      "locality",
      "subdivision_code",
      "subdivision_text",
      "postal_code",
      "country_code",
    ]) &&
    validText(value.recipient, 240) &&
    validText(value.line1, 500) &&
    (value.line2 === null || validText(value.line2, 500)) &&
    (value.locality === null || validText(value.locality, 160)) &&
    (value.subdivision_code === null || validText(value.subdivision_code, 40)) &&
    (value.subdivision_text === null || validText(value.subdivision_text, 100)) &&
    (value.postal_code === null || validText(value.postal_code, 40)) &&
    validText(value.country_code, 2)
  );
}
const transactionKinds: FulfillmentTransaction["kind"][] = [
  "sale",
  "collection",
  "cancellation",
  "return",
  "refund",
];
function transaction(value: unknown): value is FulfillmentTransaction {
  return (
    record(value, ["id", "kind", "amountMinor", "payment", "createdAt"]) &&
    uuid(value.id) &&
    typeof value.kind === "string" &&
    transactionKinds.includes(value.kind as FulfillmentTransaction["kind"]) &&
    safeInteger(value.amountMinor, maxOrderMinor) &&
    value.amountMinor >= 0 &&
    value.payment === "pay_on_delivery" &&
    isoDate(value.createdAt)
  );
}
function task(value: unknown): value is FulfillmentTask {
  return (
    record(value, [
      "id",
      "orderId",
      "assignedTo",
      "status",
      "revision",
      "placedAt",
      "customerStatus",
      "delivery",
      "lines",
      "totalMinor",
      "payment",
      "transactions",
    ]) &&
    uuid(value.id) &&
    uuid(value.orderId) &&
    (value.assignedTo === null || uuid(value.assignedTo)) &&
    typeof value.status === "string" &&
    statuses.includes(value.status as FulfillmentStatus) &&
    revision(value.revision) &&
    value.revision > 0 &&
    isoDate(value.placedAt) &&
    typeof value.customerStatus === "string" &&
    [
      "placed",
      "processing",
      "packed",
      "out_for_delivery",
      "delivered",
      "cancelled",
      "returned",
    ].includes(value.customerStatus) &&
    delivery(value.delivery) &&
    validOrderLines(value.lines) &&
    safeInteger(value.totalMinor, maxOrderMinor) &&
    value.totalMinor ===
      value.lines.reduce((sum, line) => sum + line.quantity * line.unitMinor, 0) &&
    value.payment === "pay_on_delivery" &&
    Array.isArray(value.transactions) &&
    value.transactions.length > 0 &&
    value.transactions.length <= 100 &&
    value.transactions.every(transaction)
  );
}
export function decodeFulfillment(value: unknown): FulfillmentSnapshot | null {
  if (
    !record(value, ["session", "tasks", "report"]) ||
    !uuid(value.session) ||
    !Array.isArray(value.tasks) ||
    value.tasks.length > pageSize ||
    !value.tasks.every(task) ||
    !record(value.report, [
      "salesMinor",
      "collectedMinor",
      "cancelledMinor",
      "returnedMinor",
      "refundedMinor",
      "orderCount",
    ])
  )
    return null;
  const ids = new Set<string>();
  for (const item of value.tasks) {
    if (ids.has(item.id)) return null;
    ids.add(item.id);
    const transactionIds = new Set<string>();
    for (const entry of item.transactions) {
      if (transactionIds.has(entry.id)) return null;
      transactionIds.add(entry.id);
    }
  }
  const report = value.report;
  if (
    ![
      "salesMinor",
      "collectedMinor",
      "cancelledMinor",
      "returnedMinor",
      "refundedMinor",
      "orderCount",
    ].every((key) => safeInteger(report[key], Number.MAX_SAFE_INTEGER))
  )
    return null;
  return { session: value.session, tasks: value.tasks, report: report as FulfillmentReport };
}

export function parseFulfillmentMutation(
  form: FormData,
):
  | { kind: "claim"; task: string; key: string; revision: number; username: string | null }
  | { kind: "transition"; order: string; task: string; next: string; key: string }
  | { kind: "collect"; order: string; task: string; key: string }
  | { kind: "return"; order: string; task: string; key: string }
  | null {
  const kind = form.get("kind");
  const key = form.get("key");
  const taskId = form.get("task");
  if (
    typeof key !== "string" ||
    !keyPattern.test(key) ||
    typeof taskId !== "string" ||
    !uuid(taskId)
  )
    return null;
  if (kind === "claim") {
    const version = Number(form.get("revision"));
    const username = form.get("username");
    if (
      !revision(version) ||
      !version ||
      (username !== null && (typeof username !== "string" || !staffUsernamePattern.test(username)))
    )
      return null;
    return { kind, task: taskId, key, revision: version, username };
  }
  const order = form.get("order");
  if (typeof order !== "string" || !uuid(order)) return null;
  if (kind === "transition") {
    const next = form.get("next");
    return typeof next === "string" && ["processing", "packed", "out_for_delivery"].includes(next)
      ? { kind, order, task: taskId, next, key }
      : null;
  }
  if (kind === "collect") return { kind, order, task: taskId, key };
  if (kind === "return") return { kind, order, task: taskId, key };
  return null;
}
