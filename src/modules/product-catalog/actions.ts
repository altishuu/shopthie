"use server";

import { refresh } from "next/cache";
import { updateCatalogProduct } from "./server";
import { updateFeaturedCollections } from "./featured-collections.server";
import type { CatalogSaveResult } from "./service";

export async function saveFeaturedCollections(_: CatalogSaveResult | null, form: FormData) {
  const result = await updateFeaturedCollections(form);
  if (result === "saved") refresh();
  return result;
}

export async function saveCatalogProduct(form: FormData) {
  const result = await updateCatalogProduct(form, "display");
  if (result === "saved") refresh();
  return result;
}

export async function setCatalogVisibility(form: FormData) {
  const result = await updateCatalogProduct(form, "visibility");
  if (result === "saved") refresh();
  return result;
}

export async function saveCatalogSpecifications(form: FormData) {
  const result = await updateCatalogProduct(form, "specifications");
  if (result === "saved") refresh();
  return result;
}
