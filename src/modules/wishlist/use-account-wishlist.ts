"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { watchSession } from "@/modules/identity/session-events";
import { changeWishlistAction } from "./actions";
import {
  readSnapshot,
  wishlistPath,
  type WishlistOperation,
  type WishlistRead,
  type WishlistResult,
} from "./model";

type WishlistProduct = { id: string; name: string; slug: string };
type View =
  | (Extract<WishlistRead, { status: "ready" }> & { products: WishlistProduct[] | null })
  | Exclude<WishlistRead, { status: "ready" }>
  | { status: "loading" };

async function readView(signal: AbortSignal): Promise<View> {
  try {
    const response = await fetch(`${wishlistPath}/state`, { cache: "no-store", signal });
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
      return { status: "ready", snapshot, products };
    if (response.status === 401 && body.status === "guest") return { status: "guest" };
    if (response.status === 403)
      return { status: body.status === "mfa_required" ? "mfa_required" : "denied" };
  } catch {
    // An unavailable provider is not proof of a guest session.
  }
  return { status: "unavailable" };
}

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

/** A single in-memory view. Never copy a private snapshot into the local commerce controller. */
export function useAccountWishlist(initialGuest = false, route = wishlistPath) {
  const [entry] = useState(route);
  const [resolved, setResolved] = useState<{ route: string; view: View }>({
    route,
    view: { status: initialGuest ? "guest" : "loading" },
  });
  // The persistent layout may cross a login boundary. Never expose the prior
  // book or enable guest writes while the destination read is in flight.
  const view: View = resolved.route === route ? resolved.view : { status: "loading" };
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
    const next = await readView(current.signal);
    if (current.signal.aborted || !active.current) return null;
    setResolved({ route, view: next });
    return next;
  }, [route]);

  const conceal = useCallback(() => {
    generation.current++;
    request.current?.abort();
    setResolved({ route, view: { status: "loading" } });
    setNotice("");
    setSelection("");
  }, [route]);
  const recheck = useCallback(() => {
    flushSync(conceal);
    void load();
  }, [conceal, load]);

  useLayoutEffect(() => {
    active.current = true;
    const leave = () => flushSync(conceal);
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) recheck();
    };
    // Only skip the first read when the server saw no session cookie. A retained
    // layout is not evidence of the current identity on Back or tab return.
    if (!initialGuest || generation.current || route !== entry) void load();
    const stop = watchSession(recheck);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restore);
    window.addEventListener("popstate", recheck);
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      active.current = false;
      stop();
      // Strict Mode replays setup without navigating. An untouched guest view
      // has neither private state to clear nor a read to renew.
      if (!initialGuest || request.current) conceal();
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("popstate", recheck);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [conceal, entry, initialGuest, load, recheck, route]);

  const snapshot = view.status === "ready" ? view.snapshot : null;
  const catalog = view.status === "ready" ? view.products : null;
  async function mutate(op: WishlistOperation, ids: string[]) {
    if (!snapshot || !catalog || saving.current || !ids.length) return false;
    const started = generation.current;
    saving.current = true;
    setPending(true);
    setNotice("");
    let result: WishlistResult = "unavailable";
    try {
      result = await changeWishlistAction(snapshot.session, snapshot.revision, op, ids);
    } catch {
      // Never replay an uncertain write. Only the independent read can update hearts.
    }
    try {
      if (!active.current || started !== generation.current) return false;
      if (result === "denied" && started === generation.current) {
        flushSync(() => {
          setResolved({ route, view: { status: "loading" } });
          setSelection("");
        });
      }
      const next = await load();
      if (!next || started !== generation.current) return false;
      if (next.status === "unavailable") {
        setNotice(resultMessage("unavailable", op));
        return false;
      }
      if (next.status !== "ready" || next.snapshot.session !== snapshot.session) {
        setSelection("");
        setNotice(resultMessage("denied", op));
        return false;
      }
      if (
        result === "saved" &&
        (next.snapshot.revision !== snapshot.revision + 1 ||
          (op !== "import" && next.snapshot.ids.includes(ids[0]) !== (op === "add")))
      )
        result = "stale";
      setNotice(resultMessage(result, op));
      if (op === "add" && (result === "saved" || result === "unchanged")) setSelection("");
      return result === "saved";
    } finally {
      saving.current = false;
      setPending(false);
    }
  }
  return { view, snapshot, catalog, selection, setSelection, notice, pending, mutate, recheck };
}
