"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useState, useRef } from "react";
import { flushSync } from "react-dom";
import { useCommerce } from "@/providers/commerce-provider";
import { formatMoney } from "@/lib/money";
import { watchSession } from "@/modules/identity/session-events";
import { changeOrderAction } from "./actions";
import { validSnapshot } from "./policy";
import type { OrderView, Orders, OrderLine, Receipt, Place, Cancel } from "./policy";
import "./checkout.css";

async function read(signal: AbortSignal): Promise<OrderView> {
  try {
    const res = await fetch("/checkout/state", { cache: "no-store", signal });
    const data = await res.json();
    if (res.ok && data.status === "ready" && validSnapshot(data.snapshot)) return data;
    if (res.status === 401 && data.status === "guest") return { status: "guest" };
    if (res.status === 403) return { status: "denied" };
  } catch {
    /* A failed request cannot establish account ownership. */
  }
  return { status: "unavailable" };
}

// Keep private data out of storefront HTML, retained routes and browser persistence.
export function CustomerCheckout() {
  const [view, setView] = useState<OrderView | null>(null);
  useLayoutEffect(() => {
    let request: AbortController | undefined;
    const conceal = () => {
      request?.abort();
      setView(null);
    };
    const load = () => {
      if (document.hidden) return;
      const current = new AbortController();
      request = current;
      void read(current.signal).then((result) => {
        if (!current.signal.aborted) setView(result);
      });
    };
    const leave = () => flushSync(conceal);
    const check = () => {
      leave();
      load();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) check();
    };
    const stop = watchSession(check);
    load();
    window.addEventListener("focus", check);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", check);
    return () => {
      stop();
      conceal();
      window.removeEventListener("focus", check);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return (
    <div className="customer-checkout">
      <header className="page-heading">
        <p className="eyebrow">Your account</p>
        <h1>Checkout &amp; orders.</h1>
        <p>Pay on delivery. No online payment is taken.</p>
      </header>
      {!view ? (
        <p role="status">Checking your account…</p>
      ) : view.status === "ready" ? (
        <Panel initial={view.snapshot} onDenied={() => setView({ status: "denied" })} />
      ) : view.status === "guest" ? (
        <Link className="pill-link" href="/login">
          Sign in to order
        </Link>
      ) : (
        <p role="alert">
          Orders unavailable.{" "}
          <Link className="text-link" href="/account">
            Check your account
          </Link>
        </p>
      )}
      <Link className="text-link" href="/cart">
        Return to your bag
      </Link>
    </div>
  );
}

const failed = {
  changed: "Price or product details changed. Review the updated total and confirm again.",
  address_changed: "Your addresses changed. Review delivery again.",
  unavailable: "An item or service is unavailable. Review your bag before trying again.",
  conflict: "This bag already has an order. Check your history.",
  unknown: "Could not confirm this change. Check your history before trying again.",
};
function Panel({ initial, onDenied }: { initial: Orders; onDenied: () => void }) {
  const [snapshot, setSnapshot] = useState(initial);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [opened, setOpened] = useState("");
  const note = useRef<HTMLParagraphElement>(null);
  const active = useRef<AbortController | null>(null);
  const router = useRouter();
  const { ready, catalogAvailable, products, state, retainedBag, bagLines, prepareOrder, send } =
    useCommerce();
  useLayoutEffect(() => {
    const lease = new AbortController();
    active.current = lease;
    return () => lease.abort();
  }, []);
  useLayoutEffect(() => {
    if (message) note.current?.focus();
  }, [message]);
  const lines = state.cart.map(({ productId, variantId, quantity }) => {
    const product = products.find((p) => p.id === productId)!;
    return {
      productId,
      variantId,
      quantity,
      name: product.name,
      option: product.variants.find((v) => v.id === variantId)!.label,
      unitMinor: product.priceMinor,
    };
  });
  const existing = snapshot.orders.find((o) => o.key === state.checkoutKey);
  const limited = retainedBag || bagLines.some((l) => l.quantity < l.savedQuantity);
  function settle(order: Receipt) {
    send({ type: "settle-order", key: order.key, lines: order.lines });
  }
  async function submit(intent: { address: string } | { id: string }) {
    const signal = active.current?.signal;
    if (pending || !signal || signal.aborted) return;
    setPending(true);
    setMessage("");
    try {
      let command: Place | Cancel;
      if ("address" in intent) {
        const key = await prepareOrder(lines);
        if (!key) {
          setMessage(
            "Your bag changed or browser storage is unavailable. Reload before trying again.",
          );
          return;
        }
        command = {
          session: snapshot.session,
          key,
          address: intent.address,
          revision: snapshot.revision,
          payment: "pay_on_delivery",
          lines,
        };
      } else command = { id: intent.id, session: snapshot.session };
      if (signal.aborted) return;
      const result = await changeOrderAction(command);
      if (signal.aborted) return;
      if (result === "denied") {
        onDenied();
        return;
      }
      if (typeof result === "string") {
        setMessage(failed[result]);
        return;
      }
      // A mutation response alone is not a receipt. Read after commit under the same session.
      const next = await read(signal);
      if (signal.aborted) return;
      if (next.status !== "ready" || next.snapshot.session !== snapshot.session) {
        onDenied();
        return;
      }
      const receipt = next.snapshot.orders.find((o) => o.id === result.id);
      if (
        !receipt ||
        ("key" in command
          ? receipt.key !== command.key ||
            receipt.delivery.id !== command.address ||
            receipt.delivery.text !==
              snapshot.addresses.find((a) => a.id === command.address)?.text ||
            !sameLines(receipt.lines, command.lines)
          : receipt.id !== command.id || receipt.status !== "cancelled")
      ) {
        setMessage(failed.unknown);
        return;
      }
      setSnapshot(next.snapshot);
      setOpened(receipt.id);
      // Fulfillment can advance between placement and this verified read.
      if ("key" in command && receipt.status !== "cancelled") settle(receipt);
      setMessage(receiptMessage[receipt.status]);
      router.refresh();
    } catch {
      if (!signal.aborted) setMessage(failed.unknown);
    } finally {
      if (!signal.aborted) setPending(false);
    }
  }
  const error = message && !message.startsWith("Order ");
  return (
    <>
      {message && (
        <p role="status" className="order-note" tabIndex={-1} ref={note}>
          {message}
        </p>
      )}
      {error && (
        <button className="pill-link" onClick={() => location.reload()}>
          Reload and review
        </button>
      )}
      {!ready ? (
        <p role="status">Restoring bag…</p>
      ) : existing ? (
        <div>
          <p>This bag already has a receipt. See your order history below.</p>
          <button className="text-link" onClick={() => settle(existing)}>
            Remove ordered items from bag
          </button>
        </div>
      ) : !catalogAvailable ? (
        <p role="alert">Catalog unavailable. Your bag is saved.</p>
      ) : !lines.length ? (
        <p>No available items in your bag.</p>
      ) : (
        <div className="checkout-layout">
          <Summary lines={lines} />
          <section className="delivery-options">
            <h2>Delivery address</h2>
            <Link className="text-link" href="/account/addresses">
              {snapshot.addresses.length ? "Manage addresses" : "Save a delivery address"}
            </Link>
            {limited && (
              <p>
                Only the available quantities shown here will be ordered. The rest stay in your bag.
              </p>
            )}
            {lines.length > 100 ? (
              <p>Limit 100 options per order. Reduce your bag before checkout.</p>
            ) : (
              snapshot.addresses.length > 0 && (
                <Confirmation
                  key={JSON.stringify([lines, snapshot.revision])}
                  snapshot={snapshot}
                  lines={lines}
                  disabled={pending || !!error}
                  place={(address) => void submit({ address })}
                />
              )
            )}
          </section>
        </div>
      )}
      <section className="order-history" aria-label="Order history">
        <h2>Order history</h2>
        {!snapshot.orders.length && <p>You have no orders yet.</p>}
        {snapshot.orders.map((order) => (
          <OrderDetail
            key={`${order.id}:${order.status}`}
            order={order}
            open={order.id === opened}
            disabled={pending || !!error}
            cancel={() => void submit({ id: order.id })}
          />
        ))}
      </section>
    </>
  );
}

function sameLines(received: OrderLine[], reviewed: OrderLine[]) {
  return (
    received.length === reviewed.length &&
    reviewed.every(
      (l, i) =>
        l.productId === received[i].productId &&
        l.variantId === received[i].variantId &&
        l.quantity === received[i].quantity &&
        l.unitMinor === received[i].unitMinor &&
        l.name === received[i].name &&
        l.option === received[i].option,
    )
  );
}
function total(lines: OrderLine[]) {
  return lines.reduce((n, l) => n + l.quantity * l.unitMinor, 0);
}
function Confirmation({
  snapshot,
  lines,
  disabled,
  place,
}: {
  snapshot: Orders;
  lines: OrderLine[];
  disabled: boolean;
  place: (address: string) => void;
}) {
  const [address, select] = useState("");
  const [confirmed, confirm] = useState(false);
  return (
    <form
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled && address && confirmed) place(address);
      }}
    >
      <fieldset disabled={disabled}>
        <legend>Confirm where to deliver</legend>
        {snapshot.addresses.map((a) => (
          <label key={a.id}>
            <input
              type="radio"
              name="delivery"
              checked={a.id === address}
              onChange={() => {
                select(a.id);
                confirm(false);
              }}
              required
            />
            <span>{a.text}</span>
          </label>
        ))}
      </fieldset>
      <label>
        <input
          type="checkbox"
          disabled={disabled || !address}
          checked={confirmed}
          required
          onChange={(e) => confirm(e.target.checked)}
        />
        <span>I confirm this address and agree to pay on delivery.</span>
      </label>
      <button className="pill-link accent" disabled={!address || !confirmed || disabled}>
        Place order · {formatMoney(total(lines))}
      </button>
    </form>
  );
}
function Summary({ lines }: { lines: OrderLine[] }) {
  return (
    <div className="checkout-summary">
      <h2>Order summary</h2>
      {lines.map((l) => (
        <p key={`${l.productId}:${l.variantId}`}>
          <strong>
            {l.name} · {l.option}
          </strong>
          <br />
          {l.quantity} × {formatMoney(l.unitMinor)} = {formatMoney(l.quantity * l.unitMinor)}
        </p>
      ))}
      <dl>
        <div>
          <dt>Subtotal</dt>
          <dd>{formatMoney(total(lines))}</dd>
        </div>
        <div>
          <dt>Delivery</dt>
          <dd>{formatMoney(0)}</dd>
        </div>
        <div>
          <dt>Tax</dt>
          <dd>{formatMoney(0)}</dd>
        </div>
        <div className="subtotal-row">
          <dt>Total (USD)</dt>
          <dd>{formatMoney(total(lines))}</dd>
        </div>
      </dl>
    </div>
  );
}
const receiptMessage: Record<Receipt["status"], string> = {
  placed: "Order placed. Pay on delivery.",
  processing: "Order is processing. Pay on delivery.",
  packed: "Order packed. Pay on delivery.",
  out_for_delivery: "Order out for delivery. Pay on delivery.",
  delivered: "Order delivered. Payment collected on delivery.",
  returned: "Order returned. Refund recorded; no online transfer was made.",
  cancelled: "Order cancelled. Nothing is due.",
};
const statusLabel: Record<Receipt["status"], string> = {
  placed: "Placed",
  processing: "Processing",
  packed: "Packed",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returned: "Returned",
};
function OrderDetail({
  order,
  open,
  disabled,
  cancel,
}: {
  order: Receipt;
  open: boolean;
  disabled: boolean;
  cancel: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [expanded, setExpanded] = useState(open);
  const confirmButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (confirm) confirmButton.current?.focus();
  }, [confirm]);
  return (
    <details
      open={expanded}
      onToggle={(e) => {
        setExpanded(e.currentTarget.open);
        if (!e.currentTarget.open) setConfirm(false);
      }}
    >
      <summary>
        {statusLabel[order.status]} · {order.placedAt.slice(0, 10)} ·{" "}
        {formatMoney(order.totalMinor)}
      </summary>
      <p>Order {order.id}</p>
      <p>{order.delivery.text}</p>
      <p>
        {order.cancelledAt
          ? `Cancelled ${order.cancelledAt.slice(0, 10)} · Nothing due`
          : order.status === "returned"
            ? "Returned · Refund recorded; no online transfer was made"
            : order.status === "delivered"
              ? "Delivered · Pay on delivery collection recorded"
              : "Pay on delivery · No online payment taken"}
      </p>
      <Summary lines={order.lines} />
      {["placed", "processing", "packed"].includes(order.status) &&
        (confirm ? (
          <>
            <button ref={confirmButton} className="pill-link" disabled={disabled} onClick={cancel}>
              Confirm cancellation
            </button>{" "}
            <button className="text-link" disabled={disabled} onClick={() => setConfirm(false)}>
              Keep order
            </button>
          </>
        ) : (
          <button className="text-link" disabled={disabled} onClick={() => setConfirm(true)}>
            Cancel order
          </button>
        ))}
    </details>
  );
}
