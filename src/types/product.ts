export type ProductCategory = "headphones" | "earbuds" | "smartphones" | "speakers";
export type HeadphoneSpecificationKey = "chip" | "noise_control" | "battery";
export type HeadphoneSpecifications = Record<HeadphoneSpecificationKey, string | null>;

export type ProductAsset = {
  src: string;
  width: number;
  height: number;
  alt: string;
  creditId: string | null;
};

export type ProductVariant = {
  id: string;
  label: string;
  swatch?: string;
  imageIndex: number;
  /** A simulated frontend stock limit, never a live inventory claim. */
  demoStock: number;
  /** Capped storefront allowance, only on a validated live snapshot. */
  availableStock?: number;
};

export type Product = {
  id: string;
  slug: string;
  brand: string;
  name: string;
  description: string;
  priceMinor: number;
  currency: string;
  images: ProductAsset[];
  variants: ProductVariant[];
  specificationSources: string[];
  featured?: boolean;
} & (
  | { category: "headphones"; headphoneSpecifications: HeadphoneSpecifications }
  | {
      category: Exclude<ProductCategory, "headphones">;
      specifications: { label: string; value: string }[];
    }
);
