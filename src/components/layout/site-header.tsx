"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Heart, Menu, ShoppingBag, UserRound, X } from "lucide-react";
import { gsap, useGSAP, motion } from "@/lib/gsap";
import { cartCount } from "@/lib/cart";
import { useCommerce } from "@/providers/commerce-provider";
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
  const { state, ready: storeReady, openCart, catalogAvailable } = useCommerce();
  const motionReady = useMotionReady();
  const ready = storeReady && motionReady;
  const bagCount = cartCount(state.cart);

  useGSAP(
    () => {
      if (!open || !mobileNav.current) return;
      const media = gsap.matchMedia();
      media.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.fromTo(
          mobileNav.current,
          { y: -10, clipPath: "inset(0 0 100% 0)" },
          {
            y: 0,
            clipPath: "inset(0 0 0% 0)",
            duration: motion.duration.menu,
            ease: motion.ease.enter,
          },
        );
        gsap.fromTo(
          mobileNav.current!.querySelectorAll("a"),
          { x: -12, opacity: 0 },
          {
            x: 0,
            opacity: 1,
            stagger: 0.035,
            duration: motion.duration.menu,
            ease: motion.ease.enter,
          },
        );
      });
      return () => media.revert();
    },
    { dependencies: [open], revertOnUpdate: true },
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    const media = window.matchMedia("(min-width: 761px)");
    const onResize = () => {
      if (media.matches) setOpen(false);
    };
    const onBack = () => setOpen(false);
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
    <header className="site-header">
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
            {catalogAvailable && (
              <span className="visually-hidden">{state.wishlist.length} saved products</span>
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
              ? `${bagCount} ${bagCount === 1 ? "item" : "items"} in your demo bag`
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
            {open ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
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
          <Link key={item.href} href={item.href} onClick={() => setOpen(false)}>
            {item.label}
            <ArrowUpRight size={22} aria-hidden="true" />
          </Link>
        ))}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/account" data-no-transition onClick={() => setOpen(false)}>
          Account
          <UserRound size={20} aria-hidden="true" />
        </a>
        <Link href="/wishlist" onClick={() => setOpen(false)}>
          Wishlist
          <Heart size={20} aria-hidden="true" />
        </Link>
        <Link href="/#credits" onClick={() => setOpen(false)}>
          Image credits
          <ArrowUpRight size={22} aria-hidden="true" />
        </Link>
      </nav>
    </header>
  );
}
