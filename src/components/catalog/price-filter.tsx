"use client";

import { useId, useState, type FormEvent } from "react";
import { readPriceRange } from "@/lib/catalog";

type PriceValues = { minPrice: string; maxPrice: string };

export function PriceFilter({
  values,
  resetKey,
  urlError,
  ready,
  pending,
  onApply,
}: {
  values: PriceValues;
  resetKey: string;
  urlError?: string;
  ready: boolean;
  pending: boolean;
  onApply: (values: PriceValues) => void;
}) {
  const errorId = useId();
  const initialDraft = { resetKey, values, error: "" };
  const [savedDraft, setDraft] = useState(initialDraft);
  const draft = savedDraft.resetKey === resetKey ? savedDraft : initialDraft;
  // Restore applied prices without remounting the focused input or button.
  if (draft !== savedDraft) setDraft(draft);
  const error = draft.error || (urlError && `Price filter not applied. ${urlError}`);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || pending) return;
    const minPrice = draft.values.minPrice.trim();
    const maxPrice = draft.values.maxPrice.trim();
    const range = readPriceRange(minPrice, maxPrice);
    if (range.error) {
      setDraft({ ...draft, error: range.error });
      return;
    }
    setDraft({ resetKey, values: { minPrice, maxPrice }, error: "" });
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
            readOnly={pending}
            value={draft.values[key]}
            aria-invalid={draft.error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) =>
              setDraft({
                resetKey,
                values: { ...draft.values, [key]: event.currentTarget.value },
                error: "",
              })
            }
          />
        </label>
      ))}
      <button type="submit" disabled={!ready} aria-disabled={pending || undefined}>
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
