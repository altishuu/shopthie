import { categoryDefinitions, products } from "../data/products.ts";
import type { HeadphoneSpecificationKey, Product } from "../types/product.ts";

export const headphoneSpecificationFields = [
  { key: "chip", label: "Chip" },
  { key: "noise_control", label: "Noise control" },
  { key: "battery", label: "Battery" },
] as const satisfies readonly { key: HeadphoneSpecificationKey; label: string }[];

export const unlistedSpecification = "Not listed";

export function productSpecificationRows(
  product: Product,
): { label: string; value: string | null }[] {
  return product.category === "headphones"
    ? headphoneSpecificationFields.map(({ key, label }) => ({
        label,
        value: product.headphoneSpecifications[key],
      }))
    : product.specifications;
}

type ProductFilters = {
  query?: string;
  category?: string;
  brand?: string;
  sort?: string;
};

/** Filter into a new array before stable sorting; source records are never edited. */
export function filterProducts(items: readonly Product[], filters: ProductFilters = {}): Product[] {
  const brand = filters.brand?.trim().toLowerCase();
  const query = filters.query?.trim().toLowerCase();
  return items
    .filter(
      (product) =>
        (!filters.category ||
          filters.category === "all" ||
          product.category === filters.category) &&
        (!brand || brand === "all" || product.brand.toLowerCase() === brand) &&
        (!query ||
          `${product.brand} ${product.name} ${product.description}`.toLowerCase().includes(query)),
    )
    .sort((a, b) => {
      if (filters.sort === "price-asc") return a.priceMinor - b.priceMinor;
      if (filters.sort === "price-desc") return b.priceMinor - a.priceMinor;
      if (filters.sort === "name")
        return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
      return Number(Boolean(b.featured)) - Number(Boolean(a.featured));
    });
}

/** Route metadata lookup, not the collection’s product list. */
export function getCollection(category: string): (typeof categoryDefinitions)[number] | undefined {
  return categoryDefinitions.find((collection) => collection.slug === category);
}

export function getProduct(slug: string): Product | undefined {
  return products.find((product) => product.slug === slug);
}
