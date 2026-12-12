import { catalogMode, readStorefrontCatalog } from "@/modules/product-catalog/server";
import { CommerceCatalogUpdate } from "@/providers/commerce-provider";

// The layout is retained during navigation. This page slot follows the URL
// without changing it and shares the request's snapshot with the matched page.
export default async function CatalogUpdatePage() {
  if (catalogMode() !== "managed") return null;
  return <CommerceCatalogUpdate catalog={await readStorefrontCatalog()} />;
}
