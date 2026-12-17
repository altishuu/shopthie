"use client";
import { useState, type FormEvent } from "react";
import { historyReasons, reasons, type InventoryRow } from "./inventory";
import type { CatalogSaveResult } from "./service";
import "@/app/staff-management.css";

const feedback: Record<CatalogSaveResult, string> = {
  saved: "Inventory saved.",
  unchanged: "Balance unchanged. No adjustment recorded.",
  invalid: "Enter a whole number from 0 to 999999 and select a reason.",
  stale: "This revision has changed. Reload before counting again.",
  denied: "Access changed. Reload to check access.",
  unavailable: "Could not confirm this count. Reload before trying again.",
};
function key(row: InventoryRow) {
  return `${row.id}:${row.variant}`;
}
export function InventoryForm({
  rows,
  saveAction,
}: {
  rows: InventoryRow[];
  saveAction: (data: FormData) => Promise<CatalogSaveResult>;
}) {
  const [selected, setSelected] = useState(key(rows[0]));
  const row = rows.find((item) => key(item) === selected) ?? rows[0];
  const [result, setResult] = useState<CatalogSaveResult | null>(null);
  const [pending, setPending] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || result === "stale") return;
    const data = new FormData(e.currentTarget);
    setPending(true);
    setResult(null);
    try {
      setResult(await saveAction(data));
    } catch {
      setResult("unavailable");
    } finally {
      setPending(false);
    }
  }
  if (result === "denied" || result === "unavailable")
    return <p role="alert">{feedback[result]}</p>;
  return (
    <div className="staff-management-manager">
      <p className="identity-description">
        Set the total on hand, not the amount to add. Switching options discards unsaved changes.
      </p>
      <label className="identity-field">
        Product and option
        <select
          autoComplete="off"
          disabled={pending}
          value={key(row)}
          onChange={(e) => {
            setSelected(e.target.value);
            setResult(null);
          }}
        >
          {rows.map((item) => (
            <option key={key(item)} value={key(item)}>
              {item.name} · {item.label} ({item.id})
            </option>
          ))}
        </select>
      </label>
      <h2>
        {row.name} · {row.label}
      </h2>
      <p>
        {row.id} · {row.variant}
      </p>
      <p>
        On hand: <strong>{row.quantity}</strong> · Revision {row.revision}
      </p>
      <form
        className="identity-form"
        method="post"
        autoComplete="off"
        aria-label={`${row.name} ${row.label}`}
        onSubmit={submit}
        onChange={() => setResult(null)}
      >
        <fieldset key={`${key(row)}:${row.revision}`} disabled={pending || result === "stale"}>
          <input type="hidden" name="id" value={row.id} />
          <input type="hidden" name="variant" value={row.variant} />
          <input type="hidden" name="revision" value={row.revision} />
          <label className="identity-field">
            Counted balance
            <input
              name="quantity"
              inputMode="numeric"
              defaultValue={row.quantity}
              required
              aria-describedby="count-help"
            />
          </label>
          <p id="count-help" className="identity-description">
            Enter 0–999,999 whole units without commas. Zero marks this option out of stock.
          </p>
          <label className="identity-field">
            Adjustment reason
            <select name="reason" defaultValue="" required>
              <option value="">Choose a reason</option>
              {Object.entries(reasons).map(([code, text]) => (
                <option key={code} value={code}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        <button
          type="submit"
          className="identity-button"
          aria-disabled={pending || result === "stale"}
        >
          Save count
        </button>
        <p role="status" className="identity-form-status">
          {pending ? "Saving…" : result ? feedback[result] : ""}
        </p>
      </form>
      <h2>Recent adjustments</h2>
      {row.history.length ? (
        <ol aria-label="Recent adjustments">
          {row.history.map((event) => (
            <li key={event.revision}>
              <strong>
                Revision {event.revision} · {event.quantity} units
              </strong>
              <p>
                {historyReasons[event.reason]} ·{" "}
                <time dateTime={event.time}>{event.time.slice(0, 16).replace("T", " ")} UTC</time>
              </p>
            </li>
          ))}
        </ol>
      ) : (
        <p>No counts recorded for this option.</p>
      )}
    </div>
  );
}
