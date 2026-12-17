"use client";

import { useActionState, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ProcurementData, Source, Supplier } from "./policy";
import "./procurement.css";

type Save = (form: FormData) => Promise<string>;
const subscribe = () => () => {};
function feedback(status: string) {
  switch (status) {
    case "":
      return "";
    case "saved":
      return "Saved.";
    case "unchanged":
      return "Nothing changed.";
    case "duplicate":
      return "Receipt already recorded. Reload to review history.";
    case "denied":
      return "Access changed. Reload before continuing.";
    case "stale":
      return "Sourcing changed. Reload and review the latest terms before saving.";
    case "invalid":
      return "Not saved. Check the fields or reload for the latest revision.";
    default:
      return "Could not confirm the change. Reload before trying again.";
  }
}
function Editor({
  saveAction,
  children,
  button,
  revision,
}: {
  saveAction: Save;
  children: ReactNode;
  button: string;
  revision?: number;
}) {
  const ready = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const [result, action, pending] = useActionState(
    async (previous: { status: string; saves: number }, form: FormData) => {
      const status = await saveAction(form);
      return { status, saves: previous.saves + (status === "saved" ? 1 : 0) };
    },
    { status: "", saves: 0 },
  );
  return (
    <form
      className="identity-form"
      action={action}
      onSubmit={(event) => {
        if (!ready || pending) event.preventDefault();
      }}
      // React resets even rejected actions. Only refresh fields on a confirmed save or new revision.
      onReset={(event) => event.preventDefault()}
    >
      <fieldset key={revision ?? result.saves} disabled={!ready || pending}>
        {children}
      </fieldset>
      <button className="identity-button" type="submit" disabled={!ready} aria-disabled={pending}>
        {button}
      </button>
      <p className="identity-form-status" role="status">
        {pending ? "Saving…" : feedback(result.status)}
      </p>
    </form>
  );
}

function SupplierForm({ supplier, saveAction }: { supplier?: Supplier; saveAction: Save }) {
  return (
    <Editor
      saveAction={saveAction}
      revision={supplier?.revision}
      button={supplier ? "Save supplier" : "Add supplier"}
    >
      <input type="hidden" name="kind" value="supplier" />
      <input type="hidden" name="id" value={supplier?.id ?? ""} />
      <input type="hidden" name="revision" value={supplier?.revision ?? 0} />
      <label className="identity-field">
        Supplier name
        <input name="name" defaultValue={supplier?.name ?? ""} required maxLength={120} />
      </label>
      <label className="identity-field">
        Private contact
        <input name="contact" defaultValue={supplier?.contact ?? ""} required maxLength={240} />
      </label>
      <label className="identity-field">
        Private address
        <input name="address" defaultValue={supplier?.address ?? ""} required maxLength={500} />
      </label>
      <input type="hidden" name="archived" value={String(supplier?.archived ?? false)} />
    </Editor>
  );
}

type Props = { data: ProcurementData; saveAction: Save };
function optionKey(row: { product_id: string; variant_id: string }) {
  return `${row.product_id}:${row.variant_id}`;
}
function SourceSupplier({ suppliers, savedId }: { suppliers: Supplier[]; savedId?: string }) {
  const active = suppliers.filter((s) => !s.archived);
  // Pin the initial choice as well as manual changes to this option's draft.
  // A native select would silently fall back to the next supplier on archive.
  const [id, setId] = useState(savedId ?? active[0]?.id ?? "");
  const selected = suppliers.find((s) => s.id === id);
  const available = selected && !selected.archived;
  return (
    <label className="identity-field">
      Supplier
      <select
        name="supplier_id"
        required
        value={available ? id : ""}
        onChange={(e) => setId(e.target.value)}
      >
        {!available && (
          <option value="">
            {selected
              ? `${selected.name} archived — choose a replacement`
              : "Choose an active supplier"}
          </option>
        )}
        {active.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}
function Sourcing({ data, saveAction }: Props) {
  const [selection, setSelection] = useState("");
  const selected = data.options.find((row) => optionKey(row) === selection) ?? data.options[0];
  if (!selected || !data.suppliers.length)
    return <p>Add an active supplier and a published product to set up sourcing.</p>;
  const key = optionKey(selected);
  const source = data.sourcing.find((row) => optionKey(row) === key);
  return (
    <>
      <label className="identity-field">
        Product and option
        <select value={key} onChange={(e) => setSelection(e.target.value)}>
          {data.options.map((row) => (
            <option key={optionKey(row)} value={optionKey(row)}>
              {row.name} · {row.variant_id}
            </option>
          ))}
        </select>
      </label>
      <Editor
        key={key}
        revision={source?.revision ?? 0}
        saveAction={saveAction}
        button="Save sourcing"
      >
        <input type="hidden" name="kind" value="source" />
        <input type="hidden" name="option" value={key} />
        <input type="hidden" name="revision" value={source?.revision ?? 0} />
        <SourceSupplier suppliers={data.suppliers} savedId={source?.supplier_id} />
        <label className="identity-field">
          Supplier SKU
          <input
            name="supplier_sku"
            maxLength={120}
            defaultValue={source?.supplier_sku ?? ""}
            required
          />
        </label>
        <label className="identity-field">
          Unit cost (minor USD)
          <input
            name="cost_minor"
            inputMode="numeric"
            defaultValue={source?.unit_cost_minor ?? 0}
            required
          />
        </label>
        <label className="identity-field">
          Lead time (days)
          <input
            name="lead_days"
            inputMode="numeric"
            defaultValue={source?.lead_time_days ?? 0}
            required
          />
        </label>
        <label className="identity-field">
          Minimum order quantity
          <input
            name="minimum"
            inputMode="numeric"
            defaultValue={source?.minimum_order_quantity ?? 1}
            required
          />
        </label>
      </Editor>
    </>
  );
}
function OrderQuantities({ sources }: { sources: Source[] }) {
  // A sibling save can refresh the page while quantities are still filled.
  // Keep those terms, even if a source moved, until the quantity is cleared.
  const [pinned, setPinned] = useState(() => new Map<string, Source>());
  const current = new Map(sources.map((row) => [optionKey(row), row]));
  const rows = new Map([...current, ...pinned]);
  return [...rows].map(([key, row]) => (
    <label key={key} className="identity-field">
      Order quantity · {row.product_id} · {row.variant_id} · {row.supplier_sku} ·{" "}
      {row.unit_cost_minor} cents each (minimum {row.minimum_order_quantity})
      {current.get(key)?.revision !== row.revision && (
        <span>Sourcing changed. Clear this quantity to review current terms.</span>
      )}
      <input type="hidden" name={`revision:${key}`} value={row.revision} />
      <input
        name={`qty:${key}`}
        inputMode="numeric"
        onChange={(event) => {
          const filled = event.target.value !== "";
          if (filled === pinned.has(key)) return;
          const next = new Map(pinned);
          if (filled) next.set(key, row);
          else next.delete(key);
          setPinned(next);
        }}
      />
    </label>
  ));
}
function OrderForm({ data, saveAction }: Props) {
  const [selection, setSelection] = useState("");
  const active = data.suppliers.filter(
    (s) => !s.archived && data.sourcing.some((row) => row.supplier_id === s.id),
  );
  const supplier = active.find((s) => s.id === selection) ?? active[0];
  if (!supplier) return <p>Save sourcing for an active supplier to create an order.</p>;
  return (
    <>
      <label className="identity-field">
        Supplier
        <select value={supplier.id} onChange={(e) => setSelection(e.target.value)}>
          {active.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <Editor key={supplier.id} saveAction={saveAction} button="Create purchase order">
        <input type="hidden" name="kind" value="order" />
        <input type="hidden" name="supplier_id" value={supplier.id} />
        <label className="identity-field">
          Reference
          <input name="reference" required maxLength={80} />
        </label>
        <p>Leave unused lines blank. This records an internal order only.</p>
        <OrderQuantities sources={data.sourcing.filter((s) => s.supplier_id === supplier.id)} />
      </Editor>
    </>
  );
}
export function ProcurementPanel({ data, saveAction }: Props) {
  return (
    <div className="procurement">
      <p className="identity-description">
        Private operations only. Contacts, costs and supplier history never enter storefront
        responses.
      </p>
      <section className="identity-form" aria-labelledby="suppliers-heading">
        <h2 id="suppliers-heading">Suppliers</h2>
        <SupplierForm saveAction={saveAction} />
        {data.suppliers.map((supplier) => (
          <article key={supplier.id} className="identity-details">
            <h3>
              {supplier.name}
              {supplier.archived ? " · Archived" : ""}
            </h3>
            {supplier.archived ? (
              <>
                <p>{supplier.contact}</p>
                <p>{supplier.address}</p>
              </>
            ) : (
              <>
                <SupplierForm supplier={supplier} saveAction={saveAction} />
                <Editor saveAction={saveAction} button="Archive supplier">
                  <input type="hidden" name="kind" value="supplier" />
                  <input type="hidden" name="id" value={supplier.id} />
                  <input type="hidden" name="revision" value={supplier.revision} />
                  <input type="hidden" name="name" value={supplier.name} />
                  <input type="hidden" name="contact" value={supplier.contact} />
                  <input type="hidden" name="address" value={supplier.address} />
                  <input type="hidden" name="archived" value="true" />
                </Editor>
              </>
            )}
          </article>
        ))}
      </section>
      <section className="identity-form" aria-labelledby="sourcing-heading">
        <h2 id="sourcing-heading">Product and variant sourcing</h2>
        <Sourcing data={data} saveAction={saveAction} />
      </section>
      <section className="identity-form" aria-labelledby="orders-heading">
        <h2 id="orders-heading">Purchase orders</h2>
        <OrderForm data={data} saveAction={saveAction} />
        {data.orders.map((order) => (
          <article key={order.id} className="identity-details">
            <h3>
              {order.reference} · {order.status}
            </h3>
            <p>{data.suppliers.find((s) => s.id === order.supplier_id)?.name}</p>
            {order.lines.map((line) => (
              <p key={line.id}>
                {line.product_id} · {line.variant_id} · {line.supplier_sku} ·{" "}
                {line.quantity_received}/{line.quantity_ordered} units · cost snapshot{" "}
                {line.unit_cost_minor} cents each
              </p>
            ))}
            {(order.status === "open" || order.status === "partially_received") && (
              <Editor saveAction={saveAction} button="Receive once">
                <input type="hidden" name="kind" value="receipt" />
                <input type="hidden" name="order_id" value={order.id} />
                <p>Use one key per delivery. Reuse it on retry. Leave unreceived lines blank.</p>
                <label className="identity-field">
                  Receipt key
                  <input name="receipt_key" required maxLength={120} />
                </label>
                {order.lines
                  .filter((line) => line.quantity_received < line.quantity_ordered)
                  .map((line) => (
                    <label className="identity-field" key={line.id}>
                      Receive quantity · {line.product_id} · {line.variant_id} (
                      {line.quantity_ordered - line.quantity_received} remaining)
                      <input name={`qty:${line.id}`} inputMode="numeric" />
                    </label>
                  ))}
              </Editor>
            )}
            <h4>Receipt history</h4>
            {!order.receipts.length ? (
              <p>No receipts yet.</p>
            ) : (
              <ol aria-label="Receipt history">
                {order.receipts.map((r) => (
                  <li key={r.receipt_id}>
                    <code>{r.receipt_key}</code>
                    <time dateTime={r.received_at}>{new Date(r.received_at).toUTCString()}</time>
                    {r.lines.map((item) => {
                      const line = order.lines.find((l) => l.id === item.line_id)!;
                      return (
                        <p key={item.line_id}>
                          {line.product_id} · {line.variant_id} · {item.quantity} units
                        </p>
                      );
                    })}
                  </li>
                ))}
              </ol>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
