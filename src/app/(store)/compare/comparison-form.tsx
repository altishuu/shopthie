"use client";

import { useLayoutEffect, useState } from "react";
import type { Product } from "@/types/product";

export function ComparisonForm({
  headphones,
  first,
  second,
}: {
  headphones: Product[];
  first?: string;
  second?: string;
}) {
  const [draft, setDraft] = useState<{ first?: string; second?: string } | null>(null);

  useLayoutEffect(() => {
    // Fall back to the table's validated props, never raw URL parameters.
    const restore = () => setDraft(null);
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) restore();
    };
    window.addEventListener("popstate", restore);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("pageshow", onShow);
      // Activity can hide and restore this form without a browser pageshow.
      restore();
    };
  }, [first, second]);

  return (
    // The URL owns the comparison. Do not let the browser restore the next
    // pair's draft into the previous table before the pageshow listener mounts.
    <form className="comparison-form" action="/compare" method="get" autoComplete="off">
      {(
        [
          ["first", "First headphone", draft?.first ?? first ?? ""],
          ["second", "Second headphone", draft?.second ?? second ?? ""],
        ] as const
      ).map(([name, label, value]) => (
        <label key={name}>
          {label}
          <select
            name={name}
            value={value}
            onChange={(event) => setDraft({ ...draft, [name]: event.currentTarget.value })}
            required
          >
            <option value="">Select a headphone</option>
            {headphones.map((product) => (
              <option key={product.slug} value={product.slug}>
                {product.brand} {product.name}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button type="submit">Compare</button>
    </form>
  );
}
