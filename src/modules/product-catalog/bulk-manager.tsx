"use client";

import { useRef, useState } from "react";
import { formatMoney } from "@/lib/money";
import { parseCatalogCsv, serializeCatalogCsv, type CatalogBulkRow } from "./bulk";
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
  const selection = useRef(0);
  function download() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([serializeCatalogCsv(expected)], { type: "text/csv" }),
    );
    link.download = "shopthie-catalog.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }
  async function readFile(file: File | undefined) {
    const current = ++selection.current;
    setPreview(undefined);
    if (!file) return;
    try {
      const input = await file.text();
      if (current === selection.current) setPreview(parseCatalogCsv(input, expected));
    } catch {
      if (current === selection.current)
        setPreview({ rows: null, errors: ["The selected file could not be read."] });
    }
  }
  return (
    <section className="catalog-bulk" aria-labelledby="bulk-catalog-heading">
      <h2 id="bulk-catalog-heading">Export visible products</h2>
      <p className="identity-description">
        Hidden products are excluded. Keep all {expected.length} visible products and their
        revisions in the file.
      </p>
      <button className="identity-button" type="button" onClick={download}>
        Export catalog CSV
      </button>
      <h2>Validate changes</h2>
      <p className="identity-description">
        Preview only. This file stays in your browser and cannot change the catalog.
      </p>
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
                {preview.errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p role="status">
                CSV preview valid: {preview.rows?.length} existing products. No changes were
                applied.
              </p>
              <table aria-label="CSV preview">
                <thead>
                  <tr>
                    <th scope="col">Product</th>
                    <th scope="col">Price (USD)</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows?.map((row) => (
                    <tr key={row.id}>
                      <th scope="row">
                        {row.name}
                        <small>{row.id}</small>
                      </th>
                      <td>{formatMoney(row.priceMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}
    </section>
  );
}
