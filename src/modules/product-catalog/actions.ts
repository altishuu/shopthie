"use server";

import { refresh } from "next/cache";
import { updateCatalogProduct } from "./server";

export async function saveCatalogProduct(form: FormData) {
  const result = await updateCatalogProduct(form);
  if (result === "saved") refresh();
  return result;
}
