import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { headphoneSpecificationFields, unlistedSpecification } from "@/lib/catalog";
import { formatMoney } from "@/lib/money";
import { CatalogUnavailable } from "@/modules/product-catalog/catalog-notice";
import { catalogMode, readStorefrontCatalog } from "@/modules/product-catalog/server";
import type { Product } from "@/types/product";
import "./comparison.css";

export const metadata: Metadata = { title: "Compare headphones" };

type Selection = {
  first?: string | string[];
  second?: string | string[];
};

export default function ComparePage({ searchParams }: { searchParams: Promise<Selection> }) {
  const mode = catalogMode();
  const comparison = <Comparison searchParams={searchParams} />;
  return (
    <main id="main" className="interior-page container" tabIndex={-1}>
      <header className="page-heading">
        <Link className="text-link" href="/shop">
          Back to the collection
        </Link>
        <h1>Compare headphones</h1>
        <p>
          Compare model-level prices and published specifications. Display prices are simulated.
        </p>
      </header>
      {/* Only the fixture build needs a streaming boundary for request-time selections. */}
      {mode === "invalid" ? (
        <>
          <RouteMotionReady />
          <CatalogUnavailable />
        </>
      ) : mode === "fixture" ? (
        <Suspense
          fallback={
            <>
              <p className="comparison-loading" role="status">
                Loading headphone comparison…
              </p>
              <p className="comparison-noscript">
                The headphone comparison needs JavaScript in this demo preview.
              </p>
            </>
          }
        >
          {comparison}
        </Suspense>
      ) : (
        comparison
      )}
    </main>
  );
}

async function Comparison({ searchParams }: { searchParams: Promise<Selection> }) {
  const [catalog, selection] = await Promise.all([readStorefrontCatalog(), searchParams]);
  return (
    <>
      <RouteMotionReady />
      {catalog ? (
        <ComparisonContent catalog={catalog} selection={selection} />
      ) : (
        <CatalogUnavailable />
      )}
    </>
  );
}

function ComparisonContent({
  catalog,
  selection: { first, second },
}: {
  catalog: Product[];
  selection: Selection;
}) {
  const headphones = catalog.filter((product) => product.category === "headphones");
  const left = headphones.find((product) => product.slug === first);
  const right = headphones.find((product) => product.slug === second);
  const unavailable = (first && !left) || (second && !right);
  const duplicate = left && left.slug === right?.slug;
  const enoughHeadphones = headphones.length >= 2;

  return (
    <>
      {unavailable && (
        <p className="comparison-notice">
          One or more selections are unavailable.{enoughHeadphones && " Choose another headphone."}
        </p>
      )}
      {!enoughHeadphones ? (
        <p>Fewer than two headphones are currently available to compare.</p>
      ) : (
        <form className="comparison-form" action="/compare" method="get">
          {(
            [
              ["first", "First headphone", left?.slug],
              ["second", "Second headphone", right?.slug],
            ] as const
          ).map(([name, label, slug]) => (
            <label key={name}>
              {label}
              <select name={name} defaultValue={slug ?? ""} required>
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
      )}
      {duplicate && (
        <p className="comparison-notice">Choose two different headphones to compare.</p>
      )}
      {left && right && !duplicate && (
        <table className="comparison-table">
          <caption>Headphone comparison</caption>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              {[left, right].map((product) => (
                <th scope="col" key={product.slug}>
                  <Link href={`/products/${product.slug}`} prefetch={false}>
                    {product.brand} {product.name}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Display price</th>
              <td>{formatMoney(left.priceMinor)}</td>
              <td>{formatMoney(right.priceMinor)}</td>
            </tr>
            {headphoneSpecificationFields.map(({ key, label }) => (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td>{left.headphoneSpecifications[key] ?? unlistedSpecification}</td>
                <td>{right.headphoneSpecifications[key] ?? unlistedSpecification}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
