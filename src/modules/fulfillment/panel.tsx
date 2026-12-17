"use client";
import { useState, useRef, useLayoutEffect } from "react";
import Link from "next/link";
import { formatMoney } from "@/lib/money";
import type { FulfillmentSnapshot, FulfillmentTask, FulfillmentTransaction } from "./policy";
import "./fulfillment.css";

type Save = (form: FormData) => Promise<string>;
const labels: Record<FulfillmentTask["status"], string> = {
  open: "Open",
  assigned: "Assigned",
  placed: "Placed",
  processing: "Processing",
  packed: "Packed",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returned: "Returned",
};
const next: Partial<Record<FulfillmentTask["status"], [string, string]>> = {
  assigned: ["processing", "Start processing"],
  placed: ["processing", "Start processing"],
  processing: ["packed", "Mark packed"],
  packed: ["out_for_delivery", "Send out for delivery"],
};
const transactionLabels: Record<FulfillmentTransaction["kind"], string> = {
  sale: "Sale recorded",
  collection: "Pay-on-delivery collection",
  cancellation: "Cancellation recorded",
  return: "Return recorded",
  refund: "Refund recorded (no transfer)",
};
function Action({
  task,
  saveAction,
  kind,
  label,
  nextStatus,
  delegate = false,
}: {
  task: FulfillmentTask;
  saveAction: Save;
  kind: "claim" | "transition" | "collect" | "return";
  label: string;
  nextStatus?: string;
  delegate?: boolean;
}) {
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  return (
    <form
      onSubmit={(event) => {
        if (busy.current) event.preventDefault();
      }}
      action={async (form) => {
        if (busy.current) return;
        busy.current = true;
        setPending(true);
        setStatus("");
        const result = await saveAction(form).catch(() => "unavailable");
        busy.current = false;
        if (result === "denied" || result === "unavailable") location.reload();
        setStatus(
          result === "saved"
            ? "Saved."
            : result === "ineligible"
              ? "Check the username and active order fulfillment grant."
              : result === "denied"
                ? "Access changed. Reload before continuing."
                : result === "conflict"
                  ? "This task moved on. Reload to review its current status."
                  : result === "invalid"
                    ? "The request was not valid. Reload before trying again."
                    : "Could not confirm the change. Reload before trying again.",
        );
        setPending(false);
      }}
    >
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="task" value={task.id} />
      <input type="hidden" name="order" value={task.orderId} />
      <input type="hidden" name="revision" value={task.revision} />
      <input type="hidden" name="key" value={`${kind}:${task.id}:${task.revision}`} />
      {delegate && (
        <label>
          Exact Admin username
          <input name="username" required minLength={3} maxLength={32} autoComplete="off" />
        </label>
      )}
      {nextStatus && <input type="hidden" name="next" value={nextStatus} />}
      <button className="identity-button" type="submit" aria-disabled={pending}>
        {pending ? "Saving…" : label}
      </button>
      {status && <span role="status">{status}</span>}
    </form>
  );
}
function TaskCard({
  task,
  saveAction,
  owner,
}: {
  task: FulfillmentTask;
  saveAction: Save;
  owner: string | null;
}) {
  const transition = next[task.status];
  const address = task.delivery;
  const active = task.status !== "returned" && task.status !== "cancelled";
  const claim = owner && task.assignedTo !== owner;
  const heading = useRef<HTMLAnchorElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    // The last action disappears on return. Do not steal focus if the operator tabbed away.
    if (!active && restore.current && document.activeElement === document.body)
      heading.current?.focus();
    restore.current = false;
  }, [active, task.revision]);
  return (
    <article className="identity-details fulfillment-task">
      <header>
        <div>
          <p className="eyebrow">Order task</p>
          <h3>
            <Link ref={heading} href={`/admin/orders/${task.orderId}`} prefetch={false}>
              {labels[task.status]}
            </Link>
          </h3>
        </div>
        <code>{task.orderId}</code>
      </header>
      <p>
        Placed {task.placedAt.slice(0, 10)} · {formatMoney(task.totalMinor)} ·{" "}
        {task.payment.replaceAll("_", " ")}
      </p>
      <p>Customer status: {labels[task.customerStatus]}</p>
      <p>
        {[
          address.recipient,
          address.line1,
          address.line2,
          address.locality,
          address.subdivision_text ?? address.subdivision_code,
          address.postal_code,
          address.country_code,
        ]
          .filter(Boolean)
          .join(", ")}
      </p>
      <ul>
        {task.lines.map((line) => (
          <li key={`${line.productId}:${line.variantId}`}>
            {line.quantity} × {line.name} · {line.option}
          </li>
        ))}
      </ul>
      <details>
        <summary>Immutable transaction history</summary>
        <ol>
          {task.transactions.map((entry) => (
            <li key={entry.id}>
              {transactionLabels[entry.kind]} · {formatMoney(entry.amountMinor)} ·{" "}
              {entry.createdAt.slice(0, 10)}
            </li>
          ))}
        </ol>
      </details>
      <div
        className="fulfillment-actions"
        onSubmitCapture={(event) => {
          restore.current = event.currentTarget.contains(document.activeElement);
        }}
      >
        {active && (
          <Action
            task={task}
            saveAction={saveAction}
            kind={
              claim
                ? "claim"
                : transition
                  ? "transition"
                  : task.status === "out_for_delivery"
                    ? "collect"
                    : "return"
            }
            nextStatus={claim ? undefined : transition?.[0]}
            label={
              claim
                ? task.assignedTo
                  ? "Reclaim task"
                  : "Claim task"
                : (transition?.[1] ??
                  (task.status === "out_for_delivery"
                    ? "Record pay-on-delivery collection"
                    : "Record return and refund"))
            }
          />
        )}
        {task.assignedTo && <span>Assigned staff: {claim ? task.assignedTo : "You"}</span>}
        {active && owner && (
          <Action
            delegate
            task={task}
            saveAction={saveAction}
            kind="claim"
            label="Assign to Admin"
          />
        )}
      </div>
    </article>
  );
}
export function FulfillmentPanel({
  data,
  saveAction,
  owner,
}: {
  data: FulfillmentSnapshot;
  saveAction: Save;
  owner: string | null;
}) {
  return (
    <div className="fulfillment">
      <section className="identity-details" aria-labelledby="fulfillment-report-heading">
        <h2 id="fulfillment-report-heading">Persisted operations report</h2>
        <dl>
          <div>
            <dt>Sales</dt>
            <dd>{formatMoney(data.report.salesMinor)}</dd>
          </div>
          <div>
            <dt>Collected</dt>
            <dd>{formatMoney(data.report.collectedMinor)}</dd>
          </div>
          <div>
            <dt>Cancelled</dt>
            <dd>{formatMoney(data.report.cancelledMinor)}</dd>
          </div>
          <div>
            <dt>Returned</dt>
            <dd>{formatMoney(data.report.returnedMinor)}</dd>
          </div>
          <div>
            <dt>Refunds recorded</dt>
            <dd>{formatMoney(data.report.refundedMinor)}</dd>
          </div>
          <div>
            <dt>Orders</dt>
            <dd>{data.report.orderCount}</dd>
          </div>
        </dl>
        <p>
          Refunds are recorded in the immutable ledger. No money movement or external fulfillment is
          performed.
        </p>
      </section>
      <section aria-labelledby="fulfillment-queue-heading">
        <h2 id="fulfillment-queue-heading">Order queue</h2>
        {!data.tasks.length ? (
          <p>No order tasks.</p>
        ) : (
          data.tasks.map((task) => (
            <TaskCard key={task.id} task={task} saveAction={saveAction} owner={owner} />
          ))
        )}
      </section>
    </div>
  );
}
