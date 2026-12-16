export const wishlistPath = "/account/wishlist";
export const importLimit = 20;

export function importBatches(browser: readonly string[], choices: readonly string[]) {
  const available = new Set(choices);
  const ids = [...new Set(browser)].filter((id) => available.has(id));
  // Removed items are intentionally indistinguishable from unsaved ones. Allow
  // advancing past them without automatically submitting another batch.
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += importLimit) batches.push(ids.slice(i, i + importLimit));
  return batches;
}

export type WishlistSnapshot = { session: string; revision: number; ids: string[] };
export type WishlistRead =
  | { status: "ready"; snapshot: WishlistSnapshot }
  | { status: "guest" | "mfa_required" | "denied" | "unavailable" };
export type WishlistOperation = "import" | "add" | "remove";
export type WishlistResult = "saved" | "unchanged" | "stale" | "denied" | "unavailable";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const validId = (id: unknown): id is string =>
  typeof id === "string" && id.length >= 1 && id.length <= 80;

export function readSnapshot(value: unknown): WishlistSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const { session, revision, ids } = value as Record<string, unknown>;
  if (
    typeof session !== "string" ||
    session.length !== 36 ||
    !uuid.test(session) ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(ids) ||
    !ids.every(validId) ||
    new Set(ids).size !== ids.length
  )
    return null;
  return { session, revision, ids };
}

export function readIntent(session: unknown, revision: unknown, op: unknown, ids: unknown) {
  if (
    (op !== "import" && op !== "add" && op !== "remove") ||
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > (op === "import" ? importLimit : 1)
  )
    return null;
  const snapshot = readSnapshot({ session, revision, ids: [...new Set<unknown>(ids)] });
  return snapshot && snapshot.revision <= 2147483647 ? { ...snapshot, op } : null;
}
