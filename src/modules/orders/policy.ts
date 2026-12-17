import type { CartLine } from "../../lib/cart.ts";
import { validProductSlug } from "../../lib/catalog-product-identity.ts";
import { record, revision } from "../work/policy.ts";
import { staffSubjectPattern } from "../staff-management/policy.ts";
import { validText, safeInteger, MAX_PRICE_MINOR } from "../product-catalog/service.ts";
import { decodeAddressBook } from "../addresses/policy.ts";
import type { SavedAddress } from "../addresses/types.ts";
import type { GeographyLookup } from "../geography/types.ts";

export type OrderLine = CartLine & { name: string; option: string; unitMinor: number };
export type Place = {
  session: string;
  key: string;
  address: string;
  revision: number;
  payment: "pay_on_delivery";
  lines: OrderLine[];
};
export type Cancel = { session: string; id: string };
type Destination = { id: string; text: string };
export type OrderStatus =
  "placed" | "processing" | "packed" | "out_for_delivery" | "delivered" | "cancelled" | "returned";
const orderStatuses = [
  "placed",
  "processing",
  "packed",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "returned",
] as const;
export type Receipt = {
  id: string;
  key: string;
  placedAt: string;
  cancelledAt: string | null;
  status: OrderStatus;
  delivery: Destination;
  lines: OrderLine[];
  totalMinor: number;
};
export type Orders = {
  session: string;
  revision: number;
  addresses: Destination[];
  orders: Receipt[];
};
export type OrderView =
  { status: "ready"; snapshot: Orders } | { status: "guest" | "denied" | "unavailable" };
export type OrderResult =
  | { id: string }
  | "changed"
  | "address_changed"
  | "unavailable"
  | "conflict"
  | "unknown"
  | "denied";

export function uuid(v: unknown): v is string {
  return typeof v === "string" && staffSubjectPattern.test(v);
}
export function validOrderLines(lines: unknown): lines is OrderLine[] {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 100) return false;
  const seen = new Set<string>();
  for (const l of lines) {
    if (
      !record(l, ["productId", "variantId", "quantity", "unitMinor", "name", "option"]) ||
      !validProductSlug(l.productId) ||
      !validProductSlug(l.variantId) ||
      !safeInteger(l.quantity, 5) ||
      !l.quantity ||
      !safeInteger(l.unitMinor, MAX_PRICE_MINOR) ||
      !validText(l.name, 120) ||
      !validText(l.option, 60)
    )
      return false;
    const key = `${l.productId}:${l.variantId}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}
export function validCommand(v: unknown): v is Place | Cancel {
  if (record(v, ["session", "id"])) return uuid(v.session) && uuid(v.id);
  return (
    record(v, ["session", "key", "address", "revision", "payment", "lines"]) &&
    uuid(v.session) &&
    uuid(v.key) &&
    uuid(v.address) &&
    revision(v.revision) &&
    v.revision > 0 &&
    v.payment === "pay_on_delivery" &&
    validOrderLines(v.lines)
  );
}
function destination(a: SavedAddress, getCountry: GeographyLookup): Destination {
  const country = getCountry(a.country_code)!;
  const region =
    country.subdivisions.find((s) => s.code === a.subdivision_code)?.name ?? a.subdivision_text;
  return {
    id: a.id,
    text: [a.recipient, a.line1, a.line2, a.locality, region, a.postal_code, country.name]
      .filter(Boolean)
      .join(", "),
  };
}
const date = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));
function validDestination(a: unknown): a is Destination {
  return record(a, ["id", "text"]) && uuid(a.id) && validText(a.text, 1200);
}

/** Validate the minimized wire format before rendering or settling a persisted bag. */
export function validSnapshot(data: unknown): data is Orders {
  if (
    !record(data, ["session", "revision", "addresses", "orders"]) ||
    !uuid(data.session) ||
    !revision(data.revision) ||
    !Array.isArray(data.addresses) ||
    data.addresses.length > 10 ||
    !data.addresses.every(validDestination) ||
    !Array.isArray(data.orders)
  )
    return false;
  const ids = new Set<string>(),
    keys = new Set<string>();
  for (const row of data.orders) {
    if (
      !record(row, [
        "id",
        "key",
        "status",
        "delivery",
        "placedAt",
        "cancelledAt",
        "totalMinor",
        "lines",
      ]) ||
      !uuid(row.id) ||
      !uuid(row.key) ||
      ids.has(row.id) ||
      keys.has(row.key) ||
      !date(row.placedAt) ||
      !validDestination(row.delivery) ||
      typeof row.status !== "string" ||
      !orderStatuses.includes(row.status as OrderStatus) ||
      (row.status === "cancelled" ? !date(row.cancelledAt) : row.cancelledAt !== null) ||
      !validOrderLines(row.lines) ||
      row.totalMinor !== row.lines.reduce((n, l) => n + l.quantity * l.unitMinor, 0)
    )
      return false;
    ids.add(row.id);
    keys.add(row.key);
  }
  return true;
}

export function decodeOrders(data: unknown, getCountry: GeographyLookup): Orders | null {
  if (
    !record(data, ["session", "book", "orders"]) ||
    !uuid(data.session) ||
    !Array.isArray(data.orders)
  )
    return null;
  const addresses = decodeAddressBook(data.book, getCountry);
  if (!addresses.valid) return null;
  const orders = [];
  for (const row of data.orders) {
    if (
      !record(row, [
        "id",
        "key",
        "status",
        "delivery",
        "placedAt",
        "cancelledAt",
        "payment",
        "currency",
        "deliveryMinor",
        "taxMinor",
        "totalMinor",
        "lines",
      ]) ||
      row.payment !== "pay_on_delivery" ||
      row.currency !== "USD" ||
      row.taxMinor !== 0 ||
      row.deliveryMinor !== 0
    )
      return null;
    const ship = decodeAddressBook({ revision: 1, addresses: [row.delivery] }, getCountry);
    if (!ship.valid) return null;
    orders.push({
      id: row.id,
      key: row.key,
      status: row.status as OrderStatus,
      placedAt: row.placedAt,
      cancelledAt: row.cancelledAt,
      delivery: destination(ship.book.addresses[0], getCountry),
      totalMinor: row.totalMinor,
      lines: row.lines,
    });
  }
  const snapshot = {
    session: data.session,
    revision: addresses.book.revision,
    addresses: addresses.book.addresses.map((a) => destination(a, getCountry)),
    orders,
  };
  return validSnapshot(snapshot) ? snapshot : null;
}
