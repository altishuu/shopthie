"use client";

import Link from "next/link";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { ProductGallery } from "@/components/product/product-gallery";
import { ProductOptions } from "@/components/product/product-options";
import { ProductStory } from "@/components/product/product-story";
import { ProductCard } from "@/components/catalog/product-card";
import {
  getBuyingGuide,
  getRelatedProducts,
  productSpecificationRows,
  unlistedSpecification,
} from "@/lib/catalog";
import { CatalogUnavailable } from "@/modules/product-catalog/catalog-notice";
import { useCommerce } from "@/providers/commerce-provider";

export function ProductDetails({ slug }: { slug: string }) {
  const { products } = useCommerce();
  const product = products.find((item) => item.slug === slug);
  if (!product) return <CatalogUnavailable />;
  const related = products.filter(
    (item) => item.id !== product.id && item.category === product.category,
  );
  const curatedRelated = getRelatedProducts(product.slug, products).filter(
    (item) => item.id !== product.id,
  );
  const suggestions = [
    ...(curatedRelated.length > 0 ? curatedRelated : related),
    ...products.filter((item) => item.id !== product.id && item.category !== product.category),
  ].slice(0, 3);
  const buyingGuide = getBuyingGuide(product.category);

  return (
    <>
      <div className="product-detail-grid">
        <ProductGallery product={product} />
        <div id="product-purchase" className="product-detail-copy" tabIndex={-1}>
          <p className="eyebrow">
            {product.brand} / {product.category}
          </p>
          <h1 className="product-title">{product.name}</h1>
          <p className="product-description">{product.description}</p>
          <ProductOptions product={product} />
          {product.specificationSources.length > 0 ? (
            <details id="product-details" className="specifications">
              <summary>Details &amp; specification sources</summary>
              <dl>
                {productSpecificationRows(product).map(({ label, value }) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value ?? unlistedSpecification}</dd>
                  </div>
                ))}
              </dl>
              <p>
                Technical details are source-checked. Prices and stock are simulated. The
                photographed finish does not imply every configuration is pictured.
              </p>
              <ul>
                {product.specificationSources.map((source, index) => (
                  <li key={source}>
                    <a href={source}>Product reference {index + 1}</a>
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <p>No verified specifications are listed.</p>
          )}
          {product.category === "headphones" && (
            <Link
              className="text-link"
              href={{ pathname: "/compare", query: { first: product.slug } }}
              prefetch={false}
            >
              Compare headphones
            </Link>
          )}
        </div>
      </div>
      {product.specificationSources.length > 0 && <ProductStory product={product} />}
      {buyingGuide && (
        <section className="buying-guide" aria-labelledby="buying-guide-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Buying guide</p>
              <h2 id="buying-guide-title">{buyingGuide.title}</h2>
            </div>
            <p>{buyingGuide.intro}</p>
          </div>
          <ul>
            {buyingGuide.tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </section>
      )}
      <section className="related-products" aria-labelledby="related-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">A little more to explore</p>
            <h2 id="related-title">Good company.</h2>
          </div>
          <p>A few more things from the Shopthie edit.</p>
        </div>
        <div className="product-grid">
          {suggestions.map((item) => (
            <ProductCard key={item.id} product={item} />
          ))}
        </div>
      </section>
      <RouteMotionReady />
    </>
  );
}
