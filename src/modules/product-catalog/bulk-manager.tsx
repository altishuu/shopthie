"use client";

import { useState } from "react";
import {
  parseCatalogCsv,
  serializeCatalogCsv,
  type CatalogBulkRow,
} from "./bulk";
import type { CatalogEditorRow } from "./service";

function exportRows(products: readonly CatalogEditorRow[]): CatalogBulkRow[] {
  return products
    .filter(({ hidden }) => !hidden)
    .map(({ id, revision, name, description, priceMinor, hidden, omittedSpecs }) => ({
      id,
      revision,
      name,
      description,
      priceMinor,
      hidden,
      omittedSpecs,
    }));
}

export function CatalogBulkManager({ products }: { products: CatalogEditorRow[] }) {
  const [preview, setPreview] = useState<{ rows: CatalogBulkRow[] | null; errors: string[] }>();
  const expected = exportRows(products);
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([serializeCatalogCsv(expected)], { type: "text/csv" }));
    link.download = "shopthie-catalog.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }
  async function readFile(file: File | undefined) {
    if (!file) return;
    try {
      setPreview(parseCatalogCsv(await file.text(), expected));
    } catch {
      setPreview({ rows: null, errors: ["The selected file could not be read."] });
    }
  }
  return (
    <section aria-labelledby="bulk-catalog-heading">
      <h2 id="bulk-catalog-heading">Catalog CSV</h2>
      <p className="identity-description">
        Export visible existing products or validate a complete CSV before any edits are considered.
        Hidden products are intentionally excluded because this tool never creates, hides, deletes,
        publishes, or applies products.
      </p>
      <button className="identity-button" type="button" onClick={download}>
        Export catalog CSV
      </button>
      <div className="identity-field">
        <label htmlFor="catalog-csv">Import CSV for preview</label>
        <input
          id="catalog-csv"
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => void readFile(event.currentTarget.files?.[0])}
        />
      </div>
      {preview && (
        <div aria-live="polite">
          {preview.errors.length ? (
            <>
              <p role="alert">CSV preview rejected.</p>
              <ul>
                {preview.errors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            </>
          ) : (
            <>
              <p role="status">CSV preview valid: {preview.rows?.length} existing products. No changes were applied.</p>
              <ul>
                {preview.rows?.map((row) => (
                  <li key={row.id}>{row.id}: {row.name} · ${(row.priceMinor / 100).toFixed(2)}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
