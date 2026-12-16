"use client";

import Link from "next/link";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { COMMERCE_STORAGE_KEY, readBrowserWishlist } from "@/lib/browser-wishlist";
import { importBatches, importLimit, wishlistPath } from "./model";
import { useAccountWishlist } from "./use-account-wishlist";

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
  const { view, snapshot, catalog, selection, setSelection, pending, notice, mutate, recheck } =
    useAccountWishlist();
  const [batch, setBatch] = useState(0);
  const feedback = useRef<HTMLParagraphElement>(null);
  const saved = catalog?.filter((product) => snapshot?.ids.includes(product.id)) ?? [];
  const choices = catalog?.filter((product) => !snapshot?.ids.includes(product.id)) ?? [];
  const batches = importBatches(
    browserWishlistIds,
    choices.map(({ id }) => id),
  );
  const index = batches[batch] ? batch : 0;
  const importIds = batches[index] ?? [];

  async function remove(id: string, trigger: HTMLElement) {
    const changed = await mutate("remove", [id]);
    if (changed && (document.activeElement === trigger || document.activeElement === document.body))
      feedback.current?.focus();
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
      <p ref={feedback} tabIndex={-1} className="identity-form-status" role="status">
        {pending ? "Saving…" : notice}
      </p>
      {snapshot && (
        <>
          <p className="identity-description">
            Hearts in the shop save here across devices. Your bag stays in this browser.
          </p>
          {!catalog ? (
            <p className="identity-description" role="status">
              The catalog is temporarily unavailable.
            </p>
          ) : (
            <>
              {saved.length ? (
                <ul aria-label="Saved to your account" role="list">
                  {saved.map((product) => (
                    <li key={product.id}>
                      <a className="identity-text-link" href={`/products/${product.slug}`}>
                        {product.name}
                      </a>
                      <button
                        className="identity-text-link"
                        type="button"
                        aria-disabled={pending}
                        aria-label={`Remove ${product.name} from account wishlist`}
                        onClick={(event) => void remove(product.id, event.currentTarget)}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="identity-description">Nothing saved to this account yet.</p>
              )}
              {choices.length > 0 && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (choices.some(({ id }) => id === selection)) void mutate("add", [selection]);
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
              <section className="wishlist-import" aria-labelledby="import-title">
                <h2 id="import-title">From this browser</h2>
                <p className="identity-description">
                  Nothing moves automatically. Copy up to {importLimit} guest saves at a time.
                  Duplicates are skipped and removed items stay removed unless you save them
                  individually. The guest list stays on this device.
                </p>
                {batches.length > 1 && (
                  <label>
                    Group to copy
                    <select
                      value={index}
                      disabled={pending}
                      onChange={(event) => setBatch(Number(event.target.value))}
                    >
                      {batches.map((_, i) => (
                        <option key={i} value={i}>
                          {i + 1} of {batches.length}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div role="group" aria-label="Guest saves to import">
                  <p>
                    {importIds.length
                      ? choices
                          .filter((product) => importIds.includes(product.id))
                          .map((product) => product.name)
                          .join(" · ")
                      : "No other visible products saved in this browser."}
                  </p>
                </div>
                <button
                  className="identity-button"
                  type="button"
                  disabled={!importIds.length}
                  aria-disabled={pending}
                  onClick={() => void mutate("import", importIds)}
                >
                  Import browser wishlist
                </button>
              </section>
            </>
          )}
        </>
      )}
      <button
        className="identity-text-link"
        type="button"
        aria-disabled={pending || view.status === "loading"}
        onClick={() => {
          if (!pending && view.status !== "loading") recheck();
        }}
      >
        Refresh account wishlist
      </button>
    </div>
  );
}
