import { categoryDefinitions } from "../../data/products.ts";
import type { ProductCategory } from "../../types/product.ts";

export const defaultFeaturedCollections = categoryDefinitions.map(({ slug }) => slug);

export function readFeaturedOrder(input: unknown): ProductCategory[] | null {
  if (!Array.isArray(input) || input.length > defaultFeaturedCollections.length) return null;
  const slugs = Array.from(input as unknown[]);
  return slugs.every((slug): slug is ProductCategory =>
    defaultFeaturedCollections.some((known) => known === slug),
  ) && new Set(slugs).size === slugs.length
    ? slugs
    : null;
}

function isRevision(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647
  );
}

export function readFeaturedSettings(input: unknown) {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 2) return null;
  const { revision, slugs } = input as Record<string, unknown>;
  const order = readFeaturedOrder(slugs);
  return isRevision(revision) && order ? { revision, slugs: order } : null;
}

export type FeaturedSettings = NonNullable<ReturnType<typeof readFeaturedSettings>>;

export function parseFeaturedEdit(form: FormData): FeaturedSettings | null {
  if (!(form instanceof FormData)) return null;
  const revisions = form.getAll("revision");
  const slots = form.getAll("collection");
  if (
    revisions.length !== 1 ||
    typeof revisions[0] !== "string" ||
    slots.length !== defaultFeaturedCollections.length
  )
    return null;
  const revision = Number(revisions[0]);
  const slugs = readFeaturedOrder(slots.filter((slot) => slot !== ""));
  return isRevision(revision) && String(revision) === revisions[0] && slugs
    ? { revision, slugs }
    : null;
}
