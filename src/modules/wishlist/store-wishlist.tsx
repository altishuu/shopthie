"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useCommerce } from "@/providers/commerce-provider";
import { useAccountWishlist } from "./use-account-wishlist";

type StoreAccount = ReturnType<typeof useAccountWishlist> & { visible: string[] };
const AccountContext = createContext<StoreAccount | null>(null);

export function StoreWishlist({
  initialGuest,
  children,
}: {
  initialGuest: boolean;
  children: ReactNode;
}) {
  const account = useAccountWishlist(initialGuest, usePathname());
  const { overlay, products } = useCommerce();
  const saved = new Set(account.snapshot?.ids);
  const available = new Set(account.catalog?.map(({ id }) => id));
  const visible = products.map(({ id }) => id).filter((id) => saved.has(id) && available.has(id));
  return (
    <AccountContext value={{ ...account, visible }}>
      {children}
      {!overlay && <WishlistFeedback />}
    </AccountContext>
  );
}

export function WishlistFeedback() {
  const account = useContext(AccountContext);
  const message = account?.pending ? "Updating account wishlist…" : account?.notice;
  const [dismissed, setDismissed] = useState("");

  useEffect(() => {
    if (!message || account?.pending) return;
    const timer = setTimeout(() => setDismissed(message), 5500);
    return () => clearTimeout(timer);
  }, [message, account?.pending]);
  if (dismissed && dismissed !== message) setDismissed("");
  if (!account || account.view.status === "guest") return null;
  return (
    <p className="wishlist-feedback" role="status">
      {message !== dismissed ? message : ""}
    </p>
  );
}

export function useStoreWishlist() {
  const { ready, state, retainedWishlist, send } = useCommerce();
  const account = useContext(AccountContext);
  const local = !account || account.view.status === "guest";
  const wishlist = local ? state.wishlist : account.visible;
  const loading = !ready || account?.view.status === "loading";
  const unavailable = !local && !loading && !account.catalog;
  function toggle(id: string, committed: (saved: boolean) => void) {
    if (loading || unavailable || account?.pending) return;
    if (local) {
      send({ type: "wishlist", productId: id }, ({ before, state }) => {
        const saved = state.wishlist.includes(id);
        if (saved !== before.wishlist.includes(id)) committed(saved);
      });
      return;
    }
    const save = !wishlist.includes(id);
    void account.mutate(save ? "add" : "remove", [id]).then((changed) => {
      if (changed) committed(save);
    });
  }
  return {
    account,
    local,
    wishlist,
    loading,
    unavailable,
    retainedWishlist: local && retainedWishlist,
    toggle,
  };
}
