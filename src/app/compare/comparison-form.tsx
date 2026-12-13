"use client";

import { useEffect, useState } from "react";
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
  const [values, setValues] = useState({ first: first ?? "", second: second ?? "" });

  useEffect(() => {
    const syncFromURL = () => {
      const params = new URLSearchParams(window.location.search);
      setValues({ first: params.get("first") ?? "", second: params.get("second") ?? "" });
    };
    window.addEventListener("popstate", syncFromURL);
    window.addEventListener("pageshow", syncFromURL);
    return () => {
      window.removeEventListener("popstate", syncFromURL);
      window.removeEventListener("pageshow", syncFromURL);
    };
  }, []);

  return (
    <form className="comparison-form" action="/compare" method="get">
      {(
        [
          ["first", "First headphone", values.first],
          ["second", "Second headphone", values.second],
        ] as const
      ).map(([name, label, value]) => (
        <label key={name}>
          {label}
          <select
            name={name}
            value={value}
            onChange={(event) =>
              setValues((current) => ({ ...current, [name]: event.target.value }))
            }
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
