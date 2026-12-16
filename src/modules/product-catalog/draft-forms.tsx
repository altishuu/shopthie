"use client";

import { useActionState, useState } from "react";
import { categoryDefinitions } from "@/data/products";
import { maxDemoStock } from "@/lib/catalog-product-identity";
import { publishDraft, saveDraft } from "./drafts.actions";
import { readUSDPrice } from "./service";
import type { DraftFailure, ProductDraft } from "./drafts";
import "./catalog-editor.css";

const messages: Record<DraftFailure, string> = {
  invalid: "Check the slug, fields, USD price and demo quantity limits, then try again.",
  taken: "That URL slug is already taken. Choose a different slug or open the saved draft.",
  stale: "This draft changed or was published. Reopen it from Product drafts before continuing.",
  incomplete: "Complete the required fields and save a new preview before publishing.",
  denied: "Catalog editing is not available to this account.",
  unavailable:
    "The result could not be confirmed. Reopen Product drafts to check before trying again.",
};

const textFields = [
  { name: "name", label: "Name", maxLength: 120 },
  { name: "brand", label: "Brand", maxLength: 80 },
  // Never truncate a paste to a different, valid amount before validation.
  { name: "price", label: "Display price (USD)", inputMode: "decimal" },
  { name: "stock", label: "Demo quantity limit", inputMode: "numeric" },
] as const;

function canRetry(state: DraftFailure | null) {
  return state === null || state === "taken" || state === "invalid";
}

export function DraftFieldsForm({
  draft,
  canSetCommerce,
}: {
  draft?: ProductDraft;
  canSetCommerce: boolean;
}) {
  const [state, action, pending] = useActionState(saveDraft, null);
  const [fields, setFields] = useState({
    id: draft?.id ?? "",
    name: draft?.name ?? "",
    brand: draft?.brand ?? "",
    category: draft?.category ?? "",
    description: draft?.description ?? "",
    price: draft?.priceMinor == null ? "" : (draft.priceMinor / 100).toFixed(2),
    stock: draft?.demoStock?.toString() ?? "",
  });
  function change(field: keyof typeof fields, value: string) {
    setFields((previous) => ({ ...previous, [field]: value }));
  }
  const locked = pending || !canRetry(state);
  const invalid = {
    price: fields.price !== "" && readUSDPrice(fields.price) === null,
    stock:
      fields.stock !== "" && (!/^[0-9]$/.test(fields.stock) || Number(fields.stock) > maxDemoStock),
  };
  return (
    <form className="identity-form draft-fields" action={action} aria-busy={pending}>
      <input type="hidden" name="revision" value={draft?.revision ?? ""} />
      <div className="identity-field">
        <label htmlFor="draft-id">Product URL slug</label>
        <input
          id="draft-id"
          name="id"
          value={fields.id}
          onChange={(event) => change("id", event.target.value)}
          readOnly={!!draft || locked}
          required
          maxLength={80}
          pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
          aria-describedby="draft-slug-help"
        />
        <p id="draft-slug-help" className="identity-description">
          Use lowercase letters, digits and single hyphens. The slug is fixed once saved.
        </p>
      </div>
      {textFields
        .filter(({ name }) => canSetCommerce || name === "name" || name === "brand")
        .map((field) => (
          <div className="identity-field" key={field.name}>
            <label htmlFor={`draft-${field.name}`}>{field.label}</label>
            <input
              id={`draft-${field.name}`}
              name={field.name}
              maxLength={"maxLength" in field ? field.maxLength : undefined}
              aria-invalid={
                field.name === "price" || field.name === "stock" ? invalid[field.name] : undefined
              }
              inputMode={"inputMode" in field ? field.inputMode : undefined}
              aria-describedby={
                field.name === "price" || field.name === "stock" ? "draft-commerce-help" : undefined
              }
              value={fields[field.name]}
              readOnly={locked}
              onChange={(event) => change(field.name, event.target.value)}
            />
          </div>
        ))}
      {canSetCommerce && (
        <p id="draft-commerce-help" className="identity-description">
          Enter 0 to 99999.99 USD with up to two decimals and a whole demo quantity from 0 to{" "}
          {maxDemoStock}. Zero quantity means unavailable in the demo. No real stock or orders are
          involved.
        </p>
      )}
      <div className="identity-field catalog-editor-field">
        <label htmlFor="draft-category">Category</label>
        <select
          id="draft-category"
          name="category"
          disabled={locked}
          value={fields.category}
          onChange={(event) => change("category", event.target.value)}
        >
          <option value="">Choose a category</option>
          {categoryDefinitions.map(({ slug, label }) => (
            <option key={slug} value={slug}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="identity-field catalog-editor-field">
        <label htmlFor="draft-description">Description</label>
        <textarea
          id="draft-description"
          name="description"
          rows={5}
          maxLength={2000}
          value={fields.description}
          readOnly={locked}
          onChange={(event) => change("description", event.target.value)}
        />
      </div>
      <button className="identity-button" type="submit" disabled={locked}>
        {pending ? "Saving…" : "Save and preview draft"}
      </button>
      {state && <p role="alert">{messages[state]}</p>}
    </form>
  );
}

export function PublishDraftForm({ id, revision }: Pick<ProductDraft, "id" | "revision">) {
  const [state, action, pending] = useActionState(publishDraft, null);
  return (
    <form className="identity-form" action={action} aria-busy={pending}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="revision" value={revision} />
      <p className="identity-description">
        Publishing makes this saved version visible in the managed demo storefront.
      </p>
      <button className="identity-button" type="submit" disabled={pending || state !== null}>
        {pending ? "Publishing…" : "Publish product"}
      </button>
      {state && <p role="alert">{messages[state]}</p>}
    </form>
  );
}
