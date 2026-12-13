"use client";

import Link from "next/link";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { COMMERCE_STORAGE_KEY, readBrowserWishlist } from "@/lib/browser-wishlist";
import { changeWishlistAction } from "./actions";
import {
  importLimit,
  readSnapshot,
  wishlistPath,
  type WishlistOperation,
  type WishlistRead,
  type WishlistResult,
} from "./model";

type WishlistProduct = { id: string; name: string; slug: string };
type ReadyView = Extract<WishlistRead, { status: "ready" }> & {
  products: WishlistProduct[] | null;
};
type ReadView = ReadyView | Exclude<WishlistRead, { status: "ready" }>;
type View = ReadView | { status: "loading" };

function resultMessage(result: WishlistResult, op: WishlistOperation) {
  switch (result) {
    case "saved":
      return op === "import"
        ? "Browser wishlist copied. It remains saved in this browser."
        : op === "add"
          ? "Saved to your account."
          : "Removed from your account wishlist.";
    case "unchanged":
      return op === "import" ? "Nothing new to import." : "Nothing changed.";
    case "stale":
      return "Your account wishlist changed elsewhere. Review it before trying again.";
    case "denied":
      return "Your session changed. Review this wishlist before trying again.";
    case "unavailable":
      return "Could not confirm the change. Check the wishlist before trying again.";
  }
}

function subscribeToBrowserWishlist(notify: () => void) {
  const storageChanged = (event: StorageEvent) => {
    if (event.key === COMMERCE_STORAGE_KEY || event.key === null) notify();
  };
  window.addEventListener("storage", storageChanged);
  window.addEventListener("pageshow", notify);
  return () => {
    window.removeEventListener("storage", storageChanged);
    window.removeEventListener("pageshow", notify);
  };
}

function readLocalSnapshot() {
  try {
    return localStorage.getItem(COMMERCE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function AccountWishlist() {
  const stored = useSyncExternalStore(subscribeToBrowserWishlist, readLocalSnapshot, () => null);
  const browserWishlistIds = useMemo(() => readBrowserWishlist(stored), [stored]);
  const [view, setView] = useState<View>({ status: "loading" });
  const [notice, setNotice] = useState("");
  const [selection, setSelection] = useState("");
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const active = useRef(false);

  const load = useCallback(async () => {
    if (!active.current || document.visibilityState === "hidden") return null;
    request.current?.abort();
    const current = new AbortController();
    request.current = current;
    let next: ReadView = { status: "unavailable" };
    try {
      const response = await fetch(`${wishlistPath}/state`, {
        cache: "no-store",
        signal: current.signal,
      });
      const body = await response.json();
      const snapshot = response.ok && body.status === "ready" && readSnapshot(body.snapshot);
      const products = body.products;
      if (
        snapshot &&
        (products === null ||
          (Array.isArray(products) &&
            products.every(
              (product) =>
                typeof product?.id === "string" &&
                typeof product?.name === "string" &&
                typeof product?.slug === "string",
            )))
      )
        next = { status: "ready", snapshot, products };
      else if (response.status === 401 && body.status === "guest") next = { status: "guest" };
      else if (response.status === 403)
        next = { status: body.status === "mfa_required" ? "mfa_required" : "denied" };
    } catch {
      // Failed reads never leave old account data on screen.
    }
    if (current.signal.aborted || !active.current) return null;
    setView(next);
    return next;
  }, []);

  const conceal = useCallback(() => {
    generation.current++;
    request.current?.abort();
    setView({ status: "loading" });
    setNotice("");
    setSelection("");
  }, []);

  const recheck = useCallback(() => {
    flushSync(conceal);
    void load();
  }, [conceal, load]);

  useLayoutEffect(() => {
    active.current = true;
    // Remove private DOM before a browser history snapshot can freeze it.
    const leave = () => flushSync(conceal);
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) recheck();
    };
    void load();
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      active.current = false;
      conceal();
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [conceal, load, recheck]);

  const snapshot = view.status === "ready" ? view.snapshot : null;
  const catalog = view.status === "ready" ? view.products : null;
  const catalogAvailable = catalog !== null;
  const ids = snapshot?.ids ?? [];
  const saved = catalog?.filter((product) => ids.includes(product.id)) ?? [];
  const choices = catalog?.filter((product) => !ids.includes(product.id)) ?? [];
  const importableIds = new Set(choices.map(({ id }) => id));
  const importIds = browserWishlistIds.filter((id) => importableIds.has(id)).slice(0, importLimit);

  async function mutate(op: WishlistOperation, ids: string[], trigger?: HTMLElement) {
    if (!snapshot || !catalogAvailable || saving.current || !ids.length) return;
    const started = generation.current;
    saving.current = true;
    setPending(true);
    setNotice("");
    let result: WishlistResult = "unavailable";
    try {
      result = await changeWishlistAction(snapshot.session, snapshot.revision, op, ids);
    } catch {
      // A lost response does not tell us whether the server committed.
    }
    if (active.current) {
      if (result === "denied") {
        flushSync(() => {
          setView({ status: "loading" });
          setSelection("");
        });
      }
      const next = await load();
      if (next && generation.current === started) {
        const switched = next.status === "ready" && next.snapshot.session !== snapshot.session;
        setNotice(resultMessage(switched ? "denied" : result, op));
        if (op === "add" && (result === "saved" || result === "unchanged")) setSelection("");
      }
      if (
        op === "remove" &&
        trigger === document.activeElement &&
        next?.status === "ready" &&
        !next.snapshot.ids.includes(ids[0])
      ) {
        document.getElementById("identity-heading")?.focus({ preventScroll: true });
      }
      setPending(false);
    }
    saving.current = false;
  }

  return (
    <div className="account-wishlist">
      {view.status === "loading" && (
        <p className="identity-description" role="status">
          Checking your account wishlist…
        </p>
      )}
      {view.status === "guest" && (
        <Link className="identity-text-link" href={`/login?next=${wishlistPath}`} prefetch={false}>
          Sign in to see your account wishlist
        </Link>
      )}
      {view.status === "mfa_required" && (
        <Link className="identity-text-link" href="/account/security" prefetch={false}>
          Verify your session to see your account wishlist
        </Link>
      )}
      {view.status === "denied" && (
        <p className="identity-description" role="status">
          Account wishlist access is not available for this session.
        </p>
      )}
      {view.status === "unavailable" && (
        <p className="identity-description" role="status">
          Could not load your account wishlist.
        </p>
      )}
      <p className="identity-form-status" role="status">
        {pending ? "Saving…" : notice}
      </p>
      <div hidden={view.status !== "ready"}>
        {snapshot && (
          <>
            <p className="identity-description">
              Items saved here can be seen on your other devices. Storefront hearts and your bag
              still belong to this browser.
            </p>
            {!catalogAvailable ? (
              <p className="identity-description" role="status">
                The catalog is temporarily unavailable.
              </p>
            ) : saved.length ? (
              <ul aria-label="Saved to your account" role="list">
                {saved.map((product) => (
                  <li key={product.id}>
                    <Link className="identity-text-link" href={`/products/${product.slug}`}>
                      {product.name}
                    </Link>{" "}
                    <button
                      className="identity-button"
                      type="button"
                      aria-disabled={pending}
                      aria-label={`Remove ${product.name} from account wishlist`}
                      onClick={(event) => void mutate("remove", [product.id], event.currentTarget)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="identity-description">Nothing saved to this account yet.</p>
            )}
            {catalogAvailable && (
              <>
                {choices.length > 0 && (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (choices.some(({ id }) => id === selection))
                        void mutate("add", [selection]);
                    }}
                  >
                    <div className="identity-field">
                      <label htmlFor="account-wishlist-product">Product to save</label>
                      <select
                        id="account-wishlist-product"
                        value={choices.some(({ id }) => id === selection) ? selection : ""}
                        onChange={(event) => setSelection(event.target.value)}
                        required
                        disabled={pending}
                      >
                        <option value="" disabled>
                          Choose a product
                        </option>
                        {choices.map((product) => (
                          <option key={product.id} value={product.id}>
                            {product.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button className="identity-button" type="submit" aria-disabled={pending}>
                      Save to account
                    </button>
                  </form>
                )}
                <p className="identity-description">
                  Import copies up to {importLimit} visible saves without changing this browser’s
                  list. Items removed from your account stay removed unless you save them
                  individually.
                </p>
                <button
                  className="identity-button"
                  type="button"
                  disabled={!importIds.length}
                  aria-disabled={pending}
                  onClick={() => void mutate("import", importIds)}
                >
                  Import browser wishlist
                </button>
              </>
            )}
          </>
        )}
      </div>
      <button
        className="identity-text-link"
        type="button"
        aria-disabled={pending || view.status === "loading"}
        onClick={() => {
          if (!saving.current && view.status !== "loading") recheck();
        }}
      >
        Refresh account wishlist
      </button>
    </div>
  );
}
