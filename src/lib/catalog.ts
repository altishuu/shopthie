import { categoryDefinitions, products } from "../data/products.ts";
import type { HeadphoneSpecificationKey, Product } from "../types/product.ts";

export const headphoneSpecificationFields = [
  { key: "chip", label: "Chip" },
  { key: "noise_control", label: "Noise control" },
  { key: "battery", label: "Battery" },
] as const satisfies readonly { key: HeadphoneSpecificationKey; label: string }[];

export const unlistedSpecification = "Not listed";

export type BuyingGuide = {
  title: string;
  intro: string;
  tips: string[];
};

const curatedRelatedSlugs: Partial<Record<Product["category"], Record<string, string[]>>> = {
  headphones: {
    "apple-airpods-max": ["bose-quietcomfort-25"],
    "bose-quietcomfort-25": ["apple-airpods-max"],
  },
};

const buyingGuides: Partial<Record<Product["category"], BuyingGuide>> = {
  headphones: {
    title: "A considered way to compare headphones.",
    intro: "Use the details listed for each model to choose what belongs in your listening edit.",
    tips: [
      "Compare noise-control entries model by model; the collection lists the wording provided by each source.",
      "Check any listed battery details against how you plan to listen. If the entry is unlisted, confirm power requirements with the manufacturer before choosing.",
      "Use the photographed finish as a visual reference, not as a promise that every configuration is pictured.",
    ],
  },
};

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
  minPriceMinor?: number;
  maxPriceMinor?: number;
};

function readUSDMinor(value: string) {
  if (!value) return undefined;
  if (!/^(?:\d{1,14}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) return NaN;
  const [dollars, cents = ""] = value.split(".");
  // Parse cents as an integer, without multiplying a floating-point dollar amount.
  const minor = Number(dollars + cents.padEnd(2, "0"));
  return Number.isSafeInteger(minor) ? minor : NaN;
}

export function readPriceRange(min: string, max: string) {
  const minPriceMinor = readUSDMinor(min.trim());
  const maxPriceMinor = readUSDMinor(max.trim());
  if (Number.isNaN(minPriceMinor) || Number.isNaN(maxPriceMinor)) {
    return { error: "Enter USD amounts like 100 or 99.95, or leave a bound blank." };
  }
  if (minPriceMinor !== undefined && maxPriceMinor !== undefined && minPriceMinor > maxPriceMinor) {
    return { error: "Minimum price must not exceed maximum price." };
  }
  return { minPriceMinor, maxPriceMinor };
}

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
        (!brand || product.brand.toLowerCase() === brand) &&
        (filters.minPriceMinor === undefined || product.priceMinor >= filters.minPriceMinor) &&
        (filters.maxPriceMinor === undefined || product.priceMinor <= filters.maxPriceMinor) &&
        (!query ||
          product.category === query ||
          (product.category === "smartphones" && /^(smartphone|phones?)$/.test(query)) ||
          (query === "audio" && ["headphones", "earbuds", "speakers"].includes(product.category)) ||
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

/** Resolve editorial links against the supplied visible catalog snapshot. */
export function getRelatedProducts(
  currentSlug: string,
  visibleProducts: readonly Product[],
): Product[] {
  const relatedSlugs = Object.values(curatedRelatedSlugs).flatMap(
    (category) => category[currentSlug] ?? [],
  );
  return relatedSlugs
    .map((slug) => visibleProducts.find((product) => product.slug === slug))
    .filter((product): product is Product => product !== undefined);
}

export function getBuyingGuide(category: Product["category"]): BuyingGuide | undefined {
  return buyingGuides[category];
}
