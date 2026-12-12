"use client";

import { useActionState, useState } from "react";
import { categoryDefinitions } from "@/data/products";
import { saveFeaturedCollections } from "./actions";
import type { FeaturedSettings } from "./featured-collections";
import type { CatalogSaveResult } from "./service";

const messages: Record<CatalogSaveResult, string> = {
  saved: "Featured collections saved.",
  unchanged: "Featured collections are unchanged.",
  stale: "Featured collections changed in another session. Reload this page before editing again.",
  invalid: "Choose each collection at most once.",
  denied: "Your session can no longer edit featured collections. Reload this page to check access.",
  unavailable: "The change could not be confirmed. Reload this page to check the saved order.",
};

function slotsFor({ slugs }: FeaturedSettings) {
  return categoryDefinitions.map((_, index): string => slugs[index] ?? "");
}

export function FeaturedCollectionsForm({ settings }: { settings: FeaturedSettings }) {
  const [result, action, pending] = useActionState(saveFeaturedCollections, null);
  const [draft, setDraft] = useState(() => ({
    revision: settings.revision,
    slots: slotsFor(settings),
  }));
  const slots = draft.revision === settings.revision ? draft.slots : slotsFor(settings);
  const blocked = result === "stale" || result === "denied" || result === "unavailable";

  function choose(index: number, slug: string) {
    const next = [...slots];
    const previous = slug === "" ? -1 : next.indexOf(slug);
    if (previous !== -1) next[previous] = next[index];
    next[index] = slug;
    setDraft({ revision: settings.revision, slots: next });
  }

  return (
    <form action={action} className="identity-form featured-collections-form">
      <fieldset disabled={pending || blocked}>
        <input type="hidden" name="revision" value={settings.revision} />
        {categoryDefinitions.map(({ slug }, index) => (
          <div className="identity-field" key={slug}>
            <label htmlFor={`featured-position-${index}`}>Position {index + 1}</label>
            <select
              id={`featured-position-${index}`}
              name="collection"
              value={slots[index]}
              onChange={(event) => choose(index, event.currentTarget.value)}
            >
              <option value="">None</option>
              {categoryDefinitions.map(({ slug, label }) => (
                <option key={slug} value={slug}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        ))}
        <button className="identity-button" type="submit">
          Save featured collections
        </button>
      </fieldset>
      <p className="identity-form-status" role="status">
        {pending ? "Saving featured collections…" : result ? messages[result] : ""}
      </p>
    </form>
  );
}
