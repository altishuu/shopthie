import "server-only";
import { getStaffPageState } from "@/modules/staff/server";
import { createIdentityClient } from "@/platform/supabase/server";
import { normalizeProductImage } from "./image-upload";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[4-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const text = (value: FormDataEntryValue | null, max: number) =>
  typeof value === "string" && value.trim().length > 0 && Array.from(value).length <= max && !/[\u0000-\u001f\u007f-\u009f]/.test(value) ? value.trim() : null;

export type ProductImageResult = { status: "saved" | "invalid" | "stale" | "full" | "denied" | "unavailable" };

export async function changeProductImage(form: FormData): Promise<ProductImageResult> {
  const staff = await getStaffPageState();
  if (staff.status === "unavailable") return { status: "unavailable" };
  if (staff.status !== "ready" || staff.entry.role !== "owner") return { status: "denied" };
  const product = form.get("product");
  const draft = form.get("draft");
  const revision = form.get("revision");
  const operation = form.get("operation");
  if (!slug.test(String(product)) || (draft !== "true" && draft !== "false") ||
      typeof revision !== "string" || !/^(?:0|[1-9][0-9]{0,9})$/.test(revision) ||
      !["add", "remove", "replace", "up", "down"].includes(String(operation))) return { status: "invalid" };
  const key = form.get("key");
  const next = form.get("next");
  if ((operation === "remove" || operation === "replace" || operation === "up" || operation === "down") &&
      (typeof key !== "string" || !uuid.test(key))) return { status: "invalid" };
  if ((operation === "add" || operation === "replace") && (operation === "add" || !next || !uuid.test(String(next)))) return { status: "invalid" };
  const photo = operation === "add" || operation === "replace" ? await normalizeProductImage(form.get("image")) : null;
  if ((operation === "add" || operation === "replace") && !photo) return { status: "invalid" };
  const alt = photo && text(form.get("alt"), 160);
  const credit = photo && text(form.get("credit"), 160);
  if ((operation === "add" || operation === "replace") && (!alt || !credit)) return { status: "invalid" };
  try {
    const client = await createIdentityClient(true);
    const { data, error } = await client.rpc("shopthie_fixture_gallery_change", {
      p_product: product, p_draft: draft === "true", p_revision: Number(revision), p_operation: operation,
      p_key: typeof key === "string" ? key : null, p_next: typeof next === "string" ? next : crypto.randomUUID(),
      p_photo: photo ? { content: photo.content, width: photo.width, height: photo.height, alt, credit } : null,
    });
    if (error) return { status: error.code === "42501" ? "denied" : "unavailable" };
    return ["saved", "invalid", "stale", "full"].includes(data) ? { status: data } : { status: "unavailable" };
  } catch { return { status: "unavailable" }; }
}
