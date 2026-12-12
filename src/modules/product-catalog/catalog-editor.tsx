"use client";

import { useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { saveCatalogProduct, setCatalogVisibility } from "./actions";
import type { CatalogEditorRow, CatalogSaveResult } from "./service";
import "./catalog-editor.css";

const message: Record<CatalogSaveResult, string> = {
  saved: "Product saved.",
  unchanged: "No changes to save.",
  stale: "This product has changed. Reload the saved values before editing it again.",
  invalid: "Enter a name, description and valid USD price of up to $99,999.99.",
  denied: "Catalog editing is not available to this account.",
  unavailable: "Your changes could not be saved. Reload before trying again.",
};
const subscribe = () => () => {};
const hydrated = () => true;
const notHydrated = () => false;
type Operation = "display" | "hide" | "restore";

export function CatalogEditor({ products }: { products: CatalogEditorRow[] }) {
  const router = useRouter();
  const ready = useSyncExternalStore(subscribe, hydrated, notHydrated);
  const [id, setId] = useState(products[0].id);
  const [feedback, setFeedback] = useState<{ result: CatalogSaveResult; operation: Operation }>();
  const [reloadCount, setReloadCount] = useState(0);
  const [pending, startTransition] = useTransition();
  const product = products.find((item) => item.id === id)!;
  const result = feedback?.result;
  const blocked = result === "stale" || result === "denied" || result === "unavailable";
  function submit(event: FormEvent<HTMLFormElement>, operation: Operation) {
    event.preventDefault();
    if (!ready || pending || blocked) return;
    const form = new FormData(event.currentTarget);
    setFeedback(undefined);
    startTransition(async () => {
      try {
        const save = operation === "display" ? saveCatalogProduct : setCatalogVisibility;
        setFeedback({ result: await save(form), operation });
      } catch {
        setFeedback({ result: "unavailable", operation });
      }
    });
  }
  const reload = () =>
    startTransition(() => {
      router.refresh();
      setFeedback(undefined);
      setReloadCount((count) => count + 1);
    });
  return (
    <>
      <div className="identity-field catalog-editor-field">
        <label htmlFor="catalog-choice">Product</label>
        <select
          id="catalog-choice"
          value={id}
          onChange={(event) => {
            setId(event.target.value);
            setFeedback(undefined);
          }}
          disabled={!ready || pending}
        >
          {products.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} ({item.id}){item.hidden ? " — Hidden" : ""}
            </option>
          ))}
        </select>
      </div>
      <form
        method="post"
        className="identity-form"
        key={`${id}:${product.revision}:${reloadCount}`}
        onSubmit={(event) => submit(event, "display")}
        aria-busy={pending}
      >
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="revision" value={product.revision} />
        <div className="identity-field catalog-editor-field">
          <label htmlFor="catalog-name">Name</label>
          <input
            id="catalog-name"
            name="name"
            defaultValue={product.name}
            maxLength={120}
            required
            readOnly={!ready || pending}
          />
        </div>
        <div className="identity-field catalog-editor-field">
          <label htmlFor="catalog-description">Description</label>
          <textarea
            id="catalog-description"
            name="description"
            defaultValue={product.description}
            maxLength={2000}
            rows={6}
            required
            readOnly={!ready || pending}
          />
        </div>
        <div className="identity-field catalog-editor-field">
          <label htmlFor="catalog-price">Display price (USD)</label>
          <input
            id="catalog-price"
            name="price"
            defaultValue={(product.priceMinor / 100).toFixed(2)}
            inputMode="decimal"
            required
            readOnly={!ready || pending}
          />
        </div>
        <p className="identity-description">
          Use amounts such as 49.99. Price and stock are simulated.
        </p>
        <button className="identity-button" type="submit" disabled={!ready || pending || blocked}>
          {pending ? "Working…" : "Save product"}
        </button>
        {(result === "stale" || result === "unavailable") && (
          <button className="identity-button" type="button" onClick={reload} disabled={pending}>
            Reload saved values
          </button>
        )}
      </form>
      <form
        method="post"
        className="identity-form"
        aria-busy={pending}
        onSubmit={(event) => submit(event, product.hidden ? "restore" : "hide")}
      >
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="revision" value={product.revision} />
        <input type="hidden" name="visibility" value={product.hidden ? "visible" : "hidden"} />
        <p className="identity-description" id="catalog-visibility">
          {product.hidden ? "Hidden from the storefront." : "Visible on the storefront."} Hiding
          keeps the product and saved items intact. Restoring uses the same URL.
        </p>
        <button
          className="identity-button"
          type="submit"
          aria-describedby="catalog-visibility"
          disabled={!ready || pending || blocked}
        >
          {product.hidden ? "Restore product" : "Hide product"}
        </button>
      </form>
      <p role="status" className="identity-form-status">
        {feedback?.operation === "hide" && result === "saved"
          ? "Product hidden."
          : feedback?.operation === "restore" && result === "saved"
            ? "Product restored."
            : feedback?.operation !== "display" && result === "invalid"
              ? "The visibility request was invalid."
              : result && message[result]}
      </p>
    </>
  );
}
