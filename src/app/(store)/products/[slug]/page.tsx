import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { products } from "@/data/products";
import { getCollection } from "@/lib/catalog";
import { validProductSlug } from "@/lib/catalog-product-identity";
import { CatalogBreadcrumbs } from "@/components/catalog/catalog-breadcrumbs";
import { ProductDetails } from "@/components/product/product-details";
import { ordersEnabled } from "@/modules/orders/server";
import { readStorefrontCatalog } from "@/modules/product-catalog/server";
import { CatalogUnavailable } from "@/modules/product-catalog/catalog-notice";

export function generateStaticParams() {
  return products.map((product) => ({ slug: product.slug }));
}
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  if (!validProductSlug(slug)) return { title: "Product not found" };
  const catalog = await readStorefrontCatalog();
  if (!catalog) return { title: "Catalog temporarily unavailable" };
  const product = catalog.find((item) => item.slug === slug);
  if (!product) return { title: "Product not found" };
  return {
    title: `${product.brand} ${product.name}`,
    description: ordersEnabled() ? product.description : `Demo catalog: ${product.description}`,
  };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!validProductSlug(slug)) notFound();
  const catalog = await readStorefrontCatalog();
  const product = catalog?.find((item) => item.slug === slug);
  if (catalog && !product) notFound();
  const category = product && getCollection(product.category);
  const ancestors = [{ href: "/shop", label: "Shop" }];
  if (category) ancestors.push({ href: `/collections/${category.slug}`, label: category.label });
  return (
    <main id="main" className="interior-page container" tabIndex={-1}>
      <CatalogBreadcrumbs ancestors={ancestors} current={product?.name ?? "Catalog unavailable"} />
      {product ? <ProductDetails slug={slug} /> : <CatalogUnavailable />}
    </main>
  );
}
