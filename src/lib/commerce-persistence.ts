import {
  commerceReducer,
  initialCommerceState,
  parseCommerce,
  projectBag,
  type CartLine,
  serializeCommerce,
  type CommerceAction,
  type CommerceProduct,
  type CommerceState,
} from "./cart.ts";
import { COMMERCE_STORAGE_KEY } from "./browser-wishlist.ts";

export { COMMERCE_STORAGE_KEY };

/** Structural subset of LockManager, also usable by deterministic schedulers. */
export type CommerceLocks = {
  request: (
    name: string,
    options: { mode: "exclusive"; signal: AbortSignal },
    callback: () => void,
  ) => Promise<unknown>;
};

type Options = {
  products: readonly CommerceProduct[] | (() => readonly CommerceProduct[]);
  /** Live availability constrains new intents, never decoding of previously saved lines. */
  activeProducts?: () => readonly CommerceProduct[];
  preserveAuthored?: boolean;
  storage: { read: () => string | null; write: (value: string) => void };
  locks?: CommerceLocks;
  lockWaitMs?: number;
  onState: (state: CommerceState) => void;
  onStorageError: () => void;
};
export type Change = { before: CommerceState; state: CommerceState; prepared?: string };

/** Only local intents write. Remote events are hints to read current storage,
 * never snapshots to echo. Each tab queues its own intents; cooperating tabs
 * serialize the entire synchronous read/reduce/write under one origin lock.
 * Without usable locks this is best-effort, not a cross-tab atomicity claim.
 */
export function createCommercePersistence(options: Options) {
  let state = initialCommerceState;
  let available = true;
  let locks = options.locks;
  let pending = 0;
  let tail: Promise<unknown> = Promise.resolve();

  function storageError() {
    available = false;
    options.onStorageError();
  }

  const registry = () =>
    typeof options.products === "function" ? options.products() : options.products;

  function read(products = registry()) {
    if (available) {
      try {
        state = parseCommerce(options.storage.read(), products, options.preserveAuthored);
      } catch {
        storageError();
      }
    }
    return state;
  }

  function sync() {
    // A storage notification must not replace this tab's queued local work.
    // The final transaction re-reads after the queue drains instead.
    if (pending) return;
    options.onState(read());
  }

  function commit(action: CommerceAction): Change {
    const products = registry();
    const before = read(products);
    const active = options.activeProducts?.() ?? products;
    if (action.type === "prepare-order") {
      const current = projectBag(before.cart, active).filter((l) => l.quantity > 0);
      if (
        !available ||
        !locks ||
        !current.length ||
        current.length !== action.lines.length ||
        current.some(
          (l, i) =>
            l.productId !== action.lines[i].productId ||
            l.variantId !== action.lines[i].variantId ||
            l.quantity !== action.lines[i].quantity,
        )
      ) {
        return { before, state };
      }
    }
    state = commerceReducer(before, action, active);
    if (available && serializeCommerce(before) !== serializeCommerce(state)) {
      try {
        options.storage.write(serializeCommerce(state));
      } catch {
        // Keep the reduced state, including this intent, for this visit.
        storageError();
      }
    }
    if (action.type === "prepare-order" && available && locks) {
      // Read back inside the exclusive transaction, including silent write failures.
      const expected = serializeCommerce(state);
      const saved = read(products);
      options.onState(saved);
      return {
        before,
        state: saved,
        prepared:
          available && serializeCommerce(saved) === expected ? saved.checkoutKey : undefined,
      };
    }
    options.onState(state);
    return { before, state };
  }

  function exclusive(operation: () => Change): Promise<Change> {
    if (!locks || !available) return Promise.resolve(operation());
    const manager = locks;
    return new Promise((resolve, reject) => {
      const controller = new AbortController();
      let finished = false;
      const run = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try {
          resolve(operation());
        } catch (error) {
          reject(error);
        }
      };
      const fallback = () => {
        if (finished) return;
        locks = undefined;
        // Cancel a queued lock and guard against a late/nonconforming grant.
        controller.abort();
        run();
      };
      const timer = setTimeout(fallback, options.lockWaitMs ?? 2000);
      try {
        Promise.resolve(
          manager.request(
            COMMERCE_STORAGE_KEY,
            {
              mode: "exclusive",
              signal: controller.signal,
            },
            run,
          ),
        ).catch(fallback);
      } catch {
        fallback();
      }
    });
  }

  function send(action: CommerceAction): Promise<Change> {
    pending++;
    const result = tail.then(() => exclusive(() => commit(action)));
    // A rejected operation cannot poison subsequent local intents.
    tail = result.catch(() => {});
    return result.finally(() => {
      pending--;
      if (!pending) sync();
    });
  }

  // Only the opaque key joins tabs and survives a lost response. No customer,
  // price, address or receipt goes into browser persistence.
  async function prepareOrder(lines: CartLine[], key: string) {
    if (!available || !locks || !lines.length) return null;
    const change = await send({ type: "prepare-order", key, lines });
    return available && locks ? (change.prepared ?? null) : null;
  }
  return { sync, send, prepareOrder };
}
