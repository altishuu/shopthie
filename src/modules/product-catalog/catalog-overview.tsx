import Link from "next/link";
import { headphoneSpecificationFields } from "@/lib/catalog";
import type { CatalogEditorRow } from "./service";
import "./catalog-overview.css";

export function CatalogOverview({ products }: { products: readonly CatalogEditorRow[] }) {
  const hidden = products.filter((product) => product.hidden);
  const unlisted = products.filter((product) => !product.hidden && product.omittedSpecs.length);

  return (
    <section
      id="catalog-overview"
      className="catalog-overview"
      aria-labelledby="catalog-overview-heading"
    >
      <h2 id="catalog-overview-heading">Catalog overview</h2>
      <dl className="identity-details catalog-overview-counts">
        <div>
          <dt>Visible products</dt>
          <dd>{products.length - hidden.length}</dd>
        </div>
        <div>
          <dt>Hidden products</dt>
          <dd>{hidden.length}</dd>
        </div>
      </dl>
      <div>
        <h3 id="catalog-hidden-heading">Hidden products</h3>
        {hidden.length ? (
          <ul role="list" aria-labelledby="catalog-hidden-heading">
            {hidden.map(({ id, name }) => (
              <li key={id}>
                {name} ({id})
              </li>
            ))}
          </ul>
        ) : (
          <p>No hidden products.</p>
        )}
      </div>
      <div>
        <h3 id="catalog-unlisted-heading">Unlisted verified specifications</h3>
        {unlisted.length ? (
          <>
            <p>These verified headphone fields are set to “Not listed” on visible products.</p>
            <ul role="list" aria-labelledby="catalog-unlisted-heading">
              {unlisted.map(({ id, name, omittedSpecs }) => (
                <li key={id}>
                  {name} ({id}):{" "}
                  {headphoneSpecificationFields
                    .filter(({ key }) => omittedSpecs.includes(key))
                    .map(({ label }) => label)
                    .join(", ")}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>No verified specifications are unlisted on visible products.</p>
        )}
      </div>
      <p>To review or change a setting, select the matching product in the editor.</p>
      <nav className="identity-links catalog-overview-links" aria-label="Catalog tools">
        <a href="#catalog-editor">Go to product editor</a>
        <Link href="/admin/products/history" prefetch={false}>
          Catalog change history
        </Link>
      </nav>
    </section>
  );
}
