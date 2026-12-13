"use server";

import { redirect } from "next/navigation";
import { draftPath, type DraftFailure } from "./drafts";
import { writeProductDraft } from "./drafts.server";

export async function saveDraft(_: DraftFailure | null, form: FormData): Promise<DraftFailure> {
  const result = await writeProductDraft(form, "save");
  if (result.status === "saved") redirect(draftPath(result.id, true));
  return result.status;
}

export async function publishDraft(_: DraftFailure | null, form: FormData): Promise<DraftFailure> {
  const result = await writeProductDraft(form, "publish");
  // Owners stay in Operations after publishing; the store routes staff away.
  if (result.status === "saved") redirect("/admin/products");
  return result.status;
}
