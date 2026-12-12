"use client";

import { useId, useState, type FormEvent } from "react";
import { readPriceRange } from "@/lib/catalog";

type PriceValues = { minPrice: string; maxPrice: string };

export function PriceFilter({
  values,
  urlKey,
  urlError,
  ready,
  onApply,
}: {
  values: PriceValues;
  urlKey: string;
  urlError?: string;
  ready: boolean;
  onApply: (values: PriceValues) => void;
}) {
  const errorId = useId();
  const initialDraft = { urlKey, values, error: "" };
  const [savedDraft, setDraft] = useState(initialDraft);
  const draft = savedDraft.urlKey === urlKey ? savedDraft : initialDraft;
  // Reset to the applied values on navigation without remounting the focused input/button.
  if (draft !== savedDraft) setDraft(draft);
  const error = draft.error || (urlError && `Price filter not applied. ${urlError}`);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const minPrice = draft.values.minPrice.trim();
    const maxPrice = draft.values.maxPrice.trim();
    const range = readPriceRange(minPrice, maxPrice);
    if (range.error) {
      setDraft({ ...draft, error: range.error });
      return;
    }
    setDraft({ urlKey, values: { minPrice, maxPrice }, error: "" });
    onApply({ minPrice, maxPrice });
  }

  return (
    <form className="catalog-price-filter" aria-label="Filter by price" onSubmit={submit}>
      {(
        [
          ["minPrice", "Minimum price (USD)"],
          ["maxPrice", "Maximum price (USD)"],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          {label}
          <input
            type="text"
            inputMode="decimal"
            maxLength={32}
            disabled={!ready}
            value={draft.values[key]}
            aria-invalid={draft.error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) =>
              setDraft({
                urlKey,
                values: { ...draft.values, [key]: event.currentTarget.value },
                error: "",
              })
            }
          />
        </label>
      ))}
      <button type="submit" disabled={!ready}>
        Apply price filter
      </button>
      {error && (
        <p id={errorId} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
