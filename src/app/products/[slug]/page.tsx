import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { products } from "@/data/products";
import { getProduct } from "@/lib/catalog";
import { ProductDetails } from "@/components/product/product-details";
import { catalogMode, readStorefrontCatalog } from "@/modules/product-catalog/server";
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
  const product = getProduct(slug);
  if (!product) return { title: "Product not found" };
  // Managed display fields come only from the shared storefront snapshot, not static metadata.
  return catalogMode() === "fixture"
    ? { title: `${product.brand} ${product.name}`, description: product.description }
    : { title: "Product details" };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!getProduct(slug)) notFound();
  const catalog = await readStorefrontCatalog();
  if (catalog && !catalog.some((product) => product.slug === slug)) notFound();
  return (
    <main id="main" className="interior-page container" tabIndex={-1}>
      <Link className="back-link" href="/shop">
        <ArrowLeft size={15} aria-hidden="true" />
        Back to the collection
      </Link>
      {catalog ? <ProductDetails slug={slug} /> : <CatalogUnavailable />}
    </main>
  );
}
