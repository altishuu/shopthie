import { validProductSlug } from "../../lib/catalog-product-identity.ts";
import { record, revision } from "../work/policy.ts";

export type Supplier = {
  id: string;
  name: string;
  contact: string;
  address: string;
  archived: boolean;
  revision: number;
};
export type Source = {
  product_id: string;
  variant_id: string;
  supplier_id: string;
  supplier_sku: string;
  unit_cost_minor: number;
  lead_time_days: number;
  minimum_order_quantity: number;
  revision: number;
};
export type PurchaseLine = {
  id: string;
  purchase_order_id: string;
  product_id: string;
  variant_id: string;
  quantity_ordered: number;
  quantity_received: number;
  unit_cost_minor: number;
  supplier_sku: string;
};
export type Receipt = {
  receipt_id: string;
  receipt_key: string;
  received_at: string;
  lines: { line_id: string; quantity: number }[];
};
export type PurchaseOrder = {
  id: string;
  supplier_id: string;
  reference: string;
  status: "open" | "partially_received" | "received" | "cancelled";
  revision: number;
  lines: PurchaseLine[];
  receipts: Receipt[];
};
export type ProcurementData = {
  options: { product_id: string; variant_id: string; name: string }[];
  suppliers: Supplier[];
  sourcing: Source[];
  orders: PurchaseOrder[];
};

function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
  );
}
function boundedInteger(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}
function text(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= max * 2 &&
    Array.from(value).length <= max &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(value)
  );
}
function decodeSupplier(value: unknown): Supplier | null {
  if (
    !record(value, [
      "id",
      "name",
      "name_key",
      "contact",
      "address",
      "archived",
      "revision",
      "created_at",
      "updated_at",
    ])
  )
    return null;
  return uuid(value.id) &&
    text(value.name, 120) &&
    text(value.contact, 240) &&
    text(value.address, 500) &&
    typeof value.archived === "boolean" &&
    revision(value.revision)
    ? {
        id: value.id,
        name: value.name,
        contact: value.contact,
        address: value.address,
        archived: value.archived,
        revision: value.revision,
      }
    : null;
}
function decodeSource(value: unknown): Source | null {
  if (
    !record(value, [
      "product_id",
      "variant_id",
      "supplier_id",
      "supplier_sku",
      "unit_cost_minor",
      "lead_time_days",
      "minimum_order_quantity",
      "revision",
      "updated_by",
      "updated_at",
    ])
  )
    return null;
  return validProductSlug(value.product_id) &&
    validProductSlug(value.variant_id) &&
    uuid(value.supplier_id) &&
    text(value.supplier_sku, 120) &&
    boundedInteger(value.unit_cost_minor, 999999999) &&
    boundedInteger(value.lead_time_days, 3650) &&
    boundedInteger(value.minimum_order_quantity, 999999) &&
    value.minimum_order_quantity > 0 &&
    revision(value.revision)
    ? {
        product_id: value.product_id,
        variant_id: value.variant_id,
        supplier_id: value.supplier_id,
        supplier_sku: value.supplier_sku,
        unit_cost_minor: value.unit_cost_minor,
        lead_time_days: value.lead_time_days,
        minimum_order_quantity: value.minimum_order_quantity,
        revision: value.revision,
      }
    : null;
}
function decodeLine(value: unknown): PurchaseLine | null {
  if (
    !record(value, [
      "id",
      "purchase_order_id",
      "product_id",
      "variant_id",
      "quantity_ordered",
      "quantity_received",
      "unit_cost_minor",
      "supplier_sku",
      "created_at",
    ])
  )
    return null;
  return uuid(value.id) &&
    uuid(value.purchase_order_id) &&
    validProductSlug(value.product_id) &&
    validProductSlug(value.variant_id) &&
    boundedInteger(value.quantity_ordered, 999999) &&
    value.quantity_ordered > 0 &&
    boundedInteger(value.quantity_received, value.quantity_ordered) &&
    boundedInteger(value.unit_cost_minor, 999999999) &&
    text(value.supplier_sku, 120)
    ? {
        id: value.id,
        purchase_order_id: value.purchase_order_id,
        product_id: value.product_id,
        variant_id: value.variant_id,
        quantity_ordered: value.quantity_ordered,
        quantity_received: value.quantity_received,
        unit_cost_minor: value.unit_cost_minor,
        supplier_sku: value.supplier_sku,
      }
    : null;
}
function decodeReceipts(input: unknown, lines: PurchaseLine[]): Receipt[] | null {
  if (!Array.isArray(input)) return null;
  const remaining = new Map(lines.map((l) => [l.id, l.quantity_received]));
  if (remaining.size !== lines.length) return null;
  const receipts: Receipt[] = [];
  const keys = new Set<string>();
  const ids = new Set<string>();
  for (const r of input) {
    if (
      !record(r, ["receipt_id", "receipt_key", "received_at", "lines"]) ||
      !uuid(r.receipt_id) ||
      ids.has(r.receipt_id) ||
      !text(r.receipt_key, 120) ||
      !r.receipt_key ||
      keys.has(r.receipt_key) ||
      !text(r.received_at, 64) ||
      !Number.isFinite(Date.parse(r.received_at)) ||
      !Array.isArray(r.lines) ||
      !r.lines.length
    )
      return null;
    keys.add(r.receipt_key);
    ids.add(r.receipt_id);
    const items: Receipt["lines"] = [];
    for (const item of r.lines) {
      if (
        !record(item, ["line_id", "quantity"]) ||
        !uuid(item.line_id) ||
        items.some((i) => i.line_id === item.line_id)
      )
        return null;
      const available = remaining.get(item.line_id);
      if (available === undefined || !boundedInteger(item.quantity, available) || !item.quantity)
        return null;
      remaining.set(item.line_id, available - item.quantity);
      items.push({ line_id: item.line_id, quantity: item.quantity });
    }
    receipts.push({
      receipt_id: r.receipt_id,
      receipt_key: r.receipt_key,
      received_at: r.received_at,
      lines: items,
    });
  }
  return [...remaining.values()].every((n) => n === 0) ? receipts : null;
}
function decodeOrder(value: unknown): PurchaseOrder | null {
  if (
    !record(value, [
      "id",
      "supplier_id",
      "reference",
      "status",
      "revision",
      "created_by",
      "created_at",
      "updated_at",
      "lines",
      "receipts",
    ]) ||
    !uuid(value.id) ||
    !uuid(value.supplier_id) ||
    !text(value.reference, 80) ||
    !["open", "partially_received", "received", "cancelled"].includes(String(value.status)) ||
    !revision(value.revision) ||
    !Array.isArray(value.lines)
  )
    return null;
  const lines = value.lines.map(decodeLine);
  if (
    !lines.length ||
    !lines.every(
      (line): line is PurchaseLine => line !== null && line.purchase_order_id === value.id,
    )
  )
    return null;
  const receipts = decodeReceipts(value.receipts, lines);
  return receipts
    ? {
        id: value.id,
        supplier_id: value.supplier_id,
        reference: value.reference,
        status: value.status as PurchaseOrder["status"],
        revision: value.revision,
        lines,
        receipts,
      }
    : null;
}
export function decodeProcurement(value: unknown): ProcurementData | null {
  if (
    !record(value, ["options", "suppliers", "sourcing", "orders"]) ||
    !Array.isArray(value.options) ||
    !Array.isArray(value.suppliers) ||
    !Array.isArray(value.sourcing) ||
    !Array.isArray(value.orders)
  )
    return null;
  const options: ProcurementData["options"] = [];
  for (const option of value.options) {
    if (
      !record(option, ["product_id", "variant_id", "name"]) ||
      !validProductSlug(option.product_id) ||
      !validProductSlug(option.variant_id) ||
      !text(option.name, 120)
    )
      return null;
    options.push({
      product_id: option.product_id,
      variant_id: option.variant_id,
      name: option.name,
    });
  }
  const suppliers = value.suppliers.map(decodeSupplier);
  const sourcing = value.sourcing.map(decodeSource);
  const orders = value.orders.map(decodeOrder);
  return suppliers.every((row): row is Supplier => row !== null) &&
    sourcing.every((row): row is Source => row !== null) &&
    orders.every((row): row is PurchaseOrder => row !== null)
    ? { options, suppliers, sourcing, orders }
    : null;
}

function one(form: FormData, key: string) {
  const values = form.getAll(key);
  return values.length === 1 && typeof values[0] === "string" ? values[0] : null;
}
function integer(raw: string | null, max: number) {
  return raw && /^(0|[1-9][0-9]{0,9})$/.test(raw) && Number(raw) <= max ? Number(raw) : null;
}
function exactFields(form: FormData, fields: readonly string[]) {
  const keys = [...form.keys()].filter((key) => !key.startsWith("$ACTION_"));
  return (
    keys.length === fields.length &&
    fields.every((field) => form.getAll(field).length === 1) &&
    keys.every((key) => fields.includes(key))
  );
}
type OrderItem = {
  product_id: string;
  variant_id: string;
  source_revision: number;
  quantity: number;
};
export type ProcurementMutation =
  | {
      kind: "supplier";
      id: string | null;
      revision: number;
      name: string;
      contact: string;
      address: string;
      archived: boolean;
    }
  | {
      kind: "source";
      productId: string;
      variantId: string;
      supplierId: string;
      revision: number;
      sku: string;
      cost: number;
      leadDays: number;
      minimum: number;
    }
  | {
      kind: "order";
      supplierId: string;
      reference: string;
      lines: OrderItem[];
    }
  | {
      kind: "receipt";
      orderId: string;
      receiptKey: string;
      lines: { line_id: string; quantity: number }[];
    };
export function parseProcurementMutation(form: FormData): ProcurementMutation | null {
  const kind = one(form, "kind");
  if (kind === "supplier") {
    if (!exactFields(form, ["kind", "id", "revision", "name", "contact", "address", "archived"]))
      return null;
    const rawId = one(form, "id");
    const id = rawId === "" ? null : rawId;
    const revisionValue = integer(one(form, "revision"), 2147483646);
    const name = one(form, "name"),
      contact = one(form, "contact"),
      address = one(form, "address"),
      archived = one(form, "archived");
    if (
      rawId === null ||
      (id !== null && !uuid(id)) ||
      (id === null && (revisionValue !== 0 || archived !== "false")) ||
      revisionValue === null ||
      !name ||
      !contact ||
      !address ||
      !["true", "false"].includes(archived ?? "") ||
      !text(name, 120) ||
      name.trim() !== name ||
      !text(contact, 240) ||
      !text(address, 500)
    )
      return null;
    return {
      kind,
      id,
      revision: revisionValue,
      name,
      contact,
      address,
      archived: archived === "true",
    };
  }
  if (kind === "source") {
    if (
      !exactFields(form, [
        "kind",
        "option",
        "supplier_id",
        "revision",
        "supplier_sku",
        "cost_minor",
        "lead_days",
        "minimum",
      ])
    )
      return null;
    const pair = one(form, "option")?.split(":");
    if (pair?.length !== 2) return null;
    const [productId, variantId] = pair;
    const supplierId = one(form, "supplier_id"),
      sku = one(form, "supplier_sku"),
      revisionValue = integer(one(form, "revision"), 2147483646),
      cost = integer(one(form, "cost_minor"), 999999999),
      leadDays = integer(one(form, "lead_days"), 3650),
      minimum = integer(one(form, "minimum"), 999999);
    if (
      !productId ||
      !variantId ||
      !supplierId ||
      !sku ||
      !uuid(supplierId) ||
      !validProductSlug(productId) ||
      !validProductSlug(variantId) ||
      revisionValue === null ||
      cost === null ||
      leadDays === null ||
      minimum === null ||
      minimum < 1 ||
      !text(sku, 120)
    )
      return null;
    return {
      kind,
      productId,
      variantId,
      supplierId,
      revision: revisionValue,
      sku,
      cost,
      leadDays,
      minimum,
    };
  }
  if (kind !== "order" && kind !== "receipt") return null;
  const idKey = kind === "order" ? "supplier_id" : "order_id";
  const refKey = kind === "order" ? "reference" : "receipt_key";
  const id = one(form, idKey),
    ref = one(form, refKey);
  const fields = [...form.keys()].filter((key) => key.startsWith("qty:"));
  const revisions = kind === "order" ? fields.map((key) => `revision:${key.slice(4)}`) : [];
  if (
    !uuid(id) ||
    !ref ||
    !text(ref, kind === "order" ? 80 : 120) ||
    ref.trim() !== ref ||
    !exactFields(form, ["kind", idKey, refKey, ...fields, ...revisions])
  )
    return null;
  const orders: OrderItem[] = [];
  const receipts: { line_id: string; quantity: number }[] = [];
  for (const key of fields) {
    const raw = one(form, key);
    const quantity = raw === "" ? 0 : integer(raw, 999999);
    if (quantity === null || (quantity === 0 && raw !== "")) return null;
    const target = key.slice(4);
    if (kind === "order") {
      const [product_id, variant_id, extra] = target.split(":");
      if (extra !== undefined || !validProductSlug(product_id) || !validProductSlug(variant_id))
        return null;
      const source_revision = integer(one(form, `revision:${target}`), 2147483647);
      if (!source_revision) return null;
      if (quantity) orders.push({ product_id, variant_id, source_revision, quantity });
    } else {
      if (!uuid(target)) return null;
      if (quantity) receipts.push({ line_id: target, quantity });
    }
  }
  const count = orders.length + receipts.length;
  if (count < 1 || count > 100) return null;
  return kind === "order"
    ? { kind, supplierId: id, reference: ref, lines: orders }
    : { kind, orderId: id, receiptKey: ref, lines: receipts };
}
