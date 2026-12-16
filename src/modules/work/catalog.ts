import { validProductSlug } from "../../lib/catalog-product-identity.ts";
import { readDraftRows, type ProductDraft } from "../product-catalog/drafts.ts";
import {
  MAX_PRICE_MINOR,
  readRevision,
  readUSDPrice,
  safeInteger,
  validText,
  type CatalogSaveResult,
} from "../product-catalog/service.ts";
import { record, revision } from "./policy.ts";

export type Operation = "copy" | "pricing" | "publish";
export type Result = CatalogSaveResult | "incomplete";
type Live = { id: string; revision: number; name: string };
export type Selection =
  (Live & { description: string }) | (Live & { priceMinor: number }) | ProductDraft;

export function readSelection(scope: Operation, data: unknown): Selection[] | null {
  if (scope === "publish") return readDraftRows(data);
  if (!Array.isArray(data)) return null;
  const rows: Selection[] = [];
  const ids = new Set<string>();
  const keys = ["id", "name", "revision", scope === "copy" ? "description" : "price_minor"];
  for (const row of data) {
    if (
      !record(row, keys) ||
      !validProductSlug(row.id) ||
      ids.has(row.id) ||
      !validText(row.name, 120) ||
      !revision(row.revision)
    )
      return null;
    ids.add(row.id);
    const base = { id: row.id, name: row.name, revision: row.revision };
    if (scope === "copy" && validText(row.description, 2000, true))
      rows.push({ ...base, description: row.description });
    else if (scope === "pricing" && safeInteger(row.price_minor, MAX_PRICE_MINOR))
      rows.push({ ...base, priceMinor: row.price_minor });
    else return null;
  }
  return rows;
}

// Keep the action shape just as narrow as the matching database signature.
export function parseOperation(scope: Operation, form: FormData) {
  const keys = [
    "id",
    "revision",
    ...(scope === "copy" ? ["name", "description"] : scope === "pricing" ? ["price"] : ["confirm"]),
  ];
  if (!(form instanceof FormData)) return null;
  const values = new Map<string, string>();
  for (const [key, value] of form) {
    if (typeof value !== "string" || !keys.includes(key) || values.has(key)) return null;
    values.set(key, value);
  }
  if (values.size !== keys.length) return null;
  const id = values.get("id");
  const version = readRevision(values.get("revision")!);
  if (!validProductSlug(id) || version === null) return null;
  const base = { p_id: id, p_revision: version };
  if (scope === "publish" && values.get("confirm") === "yes")
    return { rpc: "shopthie_work_publish", args: base };
  if (scope === "pricing") {
    const amount = readUSDPrice(values.get("price")!);
    if (amount !== null)
      return { rpc: "shopthie_work_price", args: { ...base, p_price_minor: amount } };
  }
  if (scope === "copy") {
    const name = values.get("name")!.trim();
    const description = values.get("description")!.replaceAll("\r\n", "\n").trim();
    if (validText(name, 120) && validText(description, 2000, true))
      return {
        rpc: "shopthie_work_copy",
        args: { ...base, p_name: name, p_description: description },
      };
  }
  return null;
}
