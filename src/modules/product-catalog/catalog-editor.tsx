"use client";

import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import { unlistedSpecification } from "@/lib/catalog";
import { formatMoney } from "@/lib/money";
import { saveCatalogProduct, saveCatalogSpecifications, setCatalogVisibility } from "./actions";
import {
  editableSpecificationFields,
  parseEdit,
  readUSDPrice,
  type CatalogEditorRow,
  type CatalogSaveResult,
} from "./service";
import "./catalog-editor.css";

const message: Record<CatalogSaveResult, string> = {
  saved: "Product saved.",
  unchanged: "No changes to save.",
  stale:
    "This product has changed. Reload the saved values before editing it again. Reloading discards local edits.",
  invalid: "Enter a name, description and valid USD price of up to $99,999.99.",
  denied: "Catalog editing is not available to this account.",
  unavailable: "Your changes could not be saved. Reload before trying again.",
};
const subscribe = () => () => {};
const hydrated = () => true;
const notHydrated = () => false;
const saveAction = {
  display: saveCatalogProduct,
  specifications: saveCatalogSpecifications,
  visibility: setCatalogVisibility,
};
type Operation = keyof typeof saveAction;
type Feedback = { result: CatalogSaveResult; operation: Operation; text: string };

function feedbackMessage(result: CatalogSaveResult, operation: Operation, hidden: boolean) {
  if (result === "saved") {
    if (operation === "visibility") return hidden ? "Product restored." : "Product hidden.";
    if (operation === "specifications") return "Specifications saved.";
  }
  if (result === "invalid") {
    if (operation === "specifications") return "Choose how to list each verified specification.";
    if (operation === "visibility") return "The visibility request was invalid.";
  }
  return message[result];
}

export function CatalogEditor({ products }: { products: CatalogEditorRow[] }) {
  const router = useRouter();
  const ready = useSyncExternalStore(subscribe, hydrated, notHydrated);
  const [id, setId] = useState(products[0].id);
  const [feedback, setFeedback] = useState<Feedback>();
  const [reloadCount, setReloadCount] = useState(0);
  const [pending, startTransition] = useTransition();
  const productField = useRef<HTMLSelectElement>(null);
  const lastReload = useRef(0);
  useLayoutEffect(() => {
    if (pending || reloadCount === lastReload.current) return;
    lastReload.current = reloadCount;
    // The reload button disappears. Don't steal focus if the user moved on while waiting.
    if (document.activeElement === document.body) productField.current?.focus();
  }, [pending, reloadCount]);
  const priceField = useRef<HTMLInputElement>(null);
  const [draftPrice, setDraftPrice] = useState<string>();
  const product = products.find((item) => item.id === id)!;
  const saved = `${Math.floor(product.priceMinor / 100)}.${String(product.priceMinor % 100).padStart(2, "0")}`;
  const price = draftPrice ?? saved;
  const proposed = readUSDPrice(price);
  const specificationFields = editableSpecificationFields(id);
  // Reset controls only when their form's saved values change, not on every shared revision bump.
  const displayKey = JSON.stringify([
    id,
    reloadCount,
    product.name,
    product.description,
    product.priceMinor,
  ]);
  const specificationsKey = JSON.stringify([id, reloadCount, product.omittedSpecs]);
  const result = feedback?.result;
  const blocked = result === "stale" || result === "denied" || result === "unavailable";
  function clearOutcome() {
    if (!blocked) setFeedback(undefined);
  }
  function submit(event: FormEvent<HTMLFormElement>, operation: Operation) {
    event.preventDefault();
    if (!ready || pending || blocked) return;
    const form = new FormData(event.currentTarget);
    if (operation === "display" && !parseEdit(form, true)) {
      setFeedback({ result: "invalid", operation, text: message.invalid });
      if (proposed === null) priceField.current?.focus();
      return;
    }
    const { submitter } = event.nativeEvent as SubmitEvent;
    // Enter from a text input can submit implicitly; focus the stable button before fields reset.
    if (
      submitter instanceof HTMLButtonElement &&
      event.currentTarget.contains(document.activeElement)
    ) {
      submitter.focus();
    }
    setFeedback(undefined);
    startTransition(async () => {
      try {
        const result = await saveAction[operation](form);
        if (operation === "display" && (result === "saved" || result === "unchanged")) {
          setDraftPrice(undefined);
        }
        setFeedback({
          result,
          operation,
          text: feedbackMessage(result, operation, product.hidden),
        });
      } catch {
        setFeedback({ result: "unavailable", operation, text: message.unavailable });
      }
    });
  }
  const reload = () =>
    startTransition(() => {
      router.refresh();
      setDraftPrice(undefined);
      setFeedback(undefined);
      setReloadCount((count) => count + 1);
    });
  function outcome(operation: Operation) {
    const active = feedback?.operation === operation;
    return (
      <>
        <p
          role={active ? "status" : undefined}
          aria-live="polite"
          aria-atomic="true"
          className="identity-form-status"
          data-result={active ? result : undefined}
        >
          {active && feedback.text}
        </p>
        {active && (result === "stale" || result === "unavailable") && (
          <button className="identity-button" type="button" onClick={reload} disabled={pending}>
            Reload saved values
          </button>
        )}
      </>
    );
  }
  return (
    <>
      <div className="identity-field catalog-editor-field">
        <label htmlFor="catalog-choice">Product</label>
        <select
          id="catalog-choice"
          ref={productField}
          value={id}
          onChange={(event) => {
            setId(event.target.value);
            setDraftPrice(undefined);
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
      <div className="catalog-selection">
        <strong>{product.name}</strong>
        <span>
          {product.hidden ? "Hidden" : "Visible"} · Revision {product.revision}
        </span>
      </div>
      <form
        method="post"
        className="identity-form"
        aria-label="Product details"
        onChange={clearOutcome}
        onSubmit={(event) => submit(event, "display")}
        aria-busy={pending}
      >
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="revision" value={product.revision} />
        <div key={`name:${displayKey}`} className="identity-field catalog-editor-field">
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
        <div key={`description:${displayKey}`} className="identity-field catalog-editor-field">
          <label htmlFor="catalog-description">Description</label>
          <textarea
            id="catalog-description"
            name="description"
            defaultValue={product.description}
            maxLength={2000}
            rows={4}
            required
            readOnly={!ready || pending}
          />
        </div>
        <div className="identity-field catalog-editor-field">
          <label htmlFor="catalog-price">Display price (USD)</label>
          <input
            id="catalog-price"
            name="price"
            ref={priceField}
            value={price}
            onChange={(event) => setDraftPrice(event.target.value)}
            aria-invalid={proposed === null}
            aria-describedby="price-help price-preview"
            inputMode="decimal"
            required
            readOnly={!ready || pending}
          />
        </div>
        <p
          id="price-help"
          className={proposed === null ? "identity-error" : "identity-description"}
        >
          {proposed === null
            ? "Use 0 to 99999.99 with up to two decimal places. No symbols or commas."
            : "Save product updates the name, description and price together. When orders are enabled, this sets the checkout price."}
        </p>
        <div
          role="group"
          aria-label="Price review"
          id="price-preview"
          className="catalog-price-preview"
        >
          <span>
            Saved<strong>{formatMoney(product.priceMinor)}</strong>
          </span>
          <span>
            Proposed<strong>{proposed === null ? "—" : formatMoney(proposed)}</strong>
          </span>
          <span>
            {proposed === null
              ? "Invalid price"
              : proposed === product.priceMinor
                ? "Unchanged"
                : "Unsaved price"}
          </span>
        </div>
        <div className="catalog-actions">
          <button
            className="identity-button"
            type="submit"
            disabled={!ready}
            aria-disabled={pending || blocked}
          >
            {pending ? "Working…" : "Save product"}
          </button>
          <button
            className="identity-button operations-secondary"
            type="button"
            disabled={!ready || pending || blocked || price === saved}
            onClick={() => {
              setDraftPrice(undefined);
              clearOutcome();
              priceField.current?.focus();
            }}
          >
            Revert price
          </button>
        </div>
        {outcome("display")}
      </form>
      {!!specificationFields.length && (
        <form
          method="post"
          className="identity-form"
          onSubmit={(event) => submit(event, "specifications")}
          onChange={clearOutcome}
          aria-busy={pending}
          aria-label="Headphone specifications"
        >
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="revision" value={product.revision} />
          <h3>Headphone specifications</h3>
          <p className="identity-description">
            Choose which verified headphone specifications appear on the storefront. Fields without
            verified values are not editable and display as “Not listed”.
          </p>
          <div className="catalog-specifications">
            {specificationFields.map(({ key, label, value }) => (
              <div
                key={`${key}:${specificationsKey}`}
                className="identity-field catalog-editor-field"
              >
                <label htmlFor={`catalog-spec-${key}`}>{label}</label>
                <select
                  id={`catalog-spec-${key}`}
                  name={key}
                  defaultValue={product.omittedSpecs.includes(key) ? "omit" : "list"}
                  disabled={!ready || pending || blocked}
                >
                  <option value="list">{value}</option>
                  <option value="omit">{unlistedSpecification}</option>
                </select>
              </div>
            ))}
          </div>
          <button
            className="identity-button"
            type="submit"
            disabled={!ready}
            aria-disabled={pending || blocked}
          >
            {pending ? "Working…" : "Save specifications"}
          </button>
          {outcome("specifications")}
        </form>
      )}
      <form
        method="post"
        className="identity-form"
        aria-busy={pending}
        onSubmit={(event) => submit(event, "visibility")}
      >
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="revision" value={product.revision} />
        <input type="hidden" name="visibility" value={product.hidden ? "visible" : "hidden"} />
        <h3>Storefront visibility</h3>
        <p className="identity-description" id="catalog-visibility">
          {product.hidden ? "Hidden from the storefront." : "Visible on the storefront."} Hiding
          keeps the product and saved items intact. Restoring uses the same URL.
        </p>
        <button
          className="identity-button"
          type="submit"
          aria-describedby="catalog-visibility"
          disabled={!ready}
          aria-disabled={pending || blocked}
        >
          {product.hidden ? "Restore product" : "Hide product"}
        </button>
        {outcome("visibility")}
      </form>
    </>
  );
}
