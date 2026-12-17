"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Heart, ShoppingBag, UserRound } from "lucide-react";
import { cartCount } from "@/lib/cart";
import { useCommerce } from "@/providers/commerce-provider";
import { useStoreWishlist } from "@/modules/wishlist/store-wishlist";
import { useMotionReady } from "@/providers/motion-ready";
import "@/app/identity.css";

const navigation = [
  { href: "/shop", label: "Shop" },
  { href: "/collections/headphones", label: "Audio" },
  { href: "/about", label: "Our perspective" },
];

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const mobileNav = useRef<HTMLElement>(null);

  const { state, ready: storeReady, openCart, catalogAvailable, orders } = useCommerce();
  const motionReady = useMotionReady();
  const ready = storeReady && motionReady;
  const bagCount = cartCount(state.cart);
  const { wishlist, unavailable, loading } = useStoreWishlist();

  const dismissMenu = () => {
    // A same-page link won't trigger the route's landmark focus handoff.
    toggle.current?.focus({ preventScroll: true });
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissMenu();
    };
    const media = window.matchMedia("(min-width: 761px)");
    const onResize = () => {
      if (!media.matches) return;
      // The disclosure disappears on desktop. Prefer the same destination,
      // falling back to the wordmark for mobile-only links like credits.
      const active = document.activeElement;
      if (mobileNav.current?.contains(active) || active === toggle.current) {
        const links = toggle.current?.closest(".nav-shell")?.querySelectorAll("a");
        if (links) {
          const match = [...links].find(
            (link) => link.getAttribute("href") === active?.getAttribute("href"),
          );
          (match ?? links[0])?.focus({ preventScroll: true });
        }
      }
      setOpen(false);
    };
    const onBack = () => {
      if (mobileNav.current?.contains(document.activeElement)) dismissMenu();
      else setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onBack);
    media.addEventListener("change", onResize);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onBack);
      media.removeEventListener("change", onResize);
    };
  }, [open]);

  return (
    <header
      className="site-header"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      <div className="nav-shell">
        <Link
          href="/"
          className="wordmark"
          aria-label="Shopthie home"
          onClick={() => setOpen(false)}
        >
          shopthie<span aria-hidden="true">.</span>
        </Link>
        <nav className="desktop-nav" aria-label="Main navigation">
          <span className="nav-active-indicator" aria-hidden="true" />
          {navigation.map((item) => (
            <Link href={item.href} key={item.href}>
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="nav-tools">
          {/* Cross the workspace boundary without keeping the store in an Activity. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            className="icon-button header-account"
            href="/account"
            aria-label="Account"
            data-no-transition
          >
            <UserRound size={18} aria-hidden="true" />
          </a>
          <Link className="icon-button header-wishlist" href="/wishlist" aria-label="Wishlist">
            <Heart size={18} aria-hidden="true" />
            {catalogAvailable && !loading && !unavailable && (
              <span className="visually-hidden">{wishlist.length} saved products</span>
            )}
          </Link>
          <button
            className="bag-button"
            aria-label="Open bag"
            aria-describedby="bag-count"
            disabled={!ready}
            onClick={() => {
              setOpen(false);
              openCart();
            }}
          >
            <ShoppingBag size={17} aria-hidden="true" />
            <span className="bag-label">Bag</span>
            {catalogAvailable && (
              <span className="bag-count-badge" aria-hidden="true">
                {bagCount}
              </span>
            )}
          </button>
          <span id="bag-count" className="visually-hidden">
            {catalogAvailable
              ? `${bagCount} ${bagCount === 1 ? "item" : "items"} in your ${orders ? "" : "demo "}bag`
              : "Bag count unavailable"}
          </span>
          <button
            ref={toggle}
            className="mobile-nav-toggle"
            aria-label="Open navigation"
            aria-expanded={open}
            aria-controls="mobile-navigation"
            onClick={() => setOpen(!open)}
          >
            <span aria-hidden="true" className="menu-glyph">
              <span className="menu-bar" />
              <span className="menu-bar" />
            </span>
          </button>
        </div>
      </div>
      <nav
        ref={mobileNav}
        id="mobile-navigation"
        aria-label="Mobile navigation"
        className="mobile-nav"
        data-lenis-prevent
        hidden={!open}
      >
        {navigation.map((item) => (
          <Link key={item.href} href={item.href} onClick={dismissMenu}>
            {item.label}
            <ArrowUpRight size={22} aria-hidden="true" />
          </Link>
        ))}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/account" data-no-transition onClick={dismissMenu}>
          Account
          <UserRound size={20} aria-hidden="true" />
        </a>
        <Link href="/wishlist" onClick={dismissMenu}>
          Wishlist
          <Heart size={20} aria-hidden="true" />
        </Link>
        <Link href="/#credits" onClick={dismissMenu}>
          Image credits
          <ArrowUpRight size={22} aria-hidden="true" />
        </Link>
      </nav>
    </header>
  );
}
