import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { categoryDefinitions } from "@/data/products";
import { Catalog } from "@/components/catalog/catalog";
import { ordersEnabled } from "@/modules/orders/server";
import { CatalogBreadcrumbs } from "@/components/catalog/catalog-breadcrumbs";

export function generateStaticParams() {
  return categoryDefinitions.map((category) => ({ slug: category.slug }));
}
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const category = categoryDefinitions.find((item) => item.slug === slug);
  return category
    ? {
        title: category.label,
        description: ordersEnabled()
          ? category.description
          : `Demo catalog: ${category.description}`,
      }
    : { title: "Collection not found" };
}
export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const content = await CollectionContent({ params });
  return (
    <main id="main" className="interior-page container" tabIndex={-1}>
      {content}
    </main>
  );
}

async function CollectionContent({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const category = categoryDefinitions.find((item) => item.slug === slug);
  if (!category) notFound();
  return (
    <>
      <CatalogBreadcrumbs ancestors={[{ href: "/shop", label: "Shop" }]} current={category.label} />
      <p className="eyebrow">The Shopthie collection</p>
      <header className="page-heading">
        <h1>{category.label}.</h1>
        <div className="page-heading-bottom">
          <p>{category.description}</p>
          <span className="demo-label">
            {ordersEnabled() ? "Pay on delivery" : "Demo catalog · No purchases"}
          </span>
        </div>
      </header>
      <Catalog initialCategory={category.slug} />
    </>
  );
}
