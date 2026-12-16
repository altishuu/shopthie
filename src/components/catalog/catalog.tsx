"use client";

import {
  Suspense,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
  type MouseEvent,
} from "react";
import Image from "next/image";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { categoryDefinitions } from "@/data/products";
import { useCommerce } from "@/providers/commerce-provider";
import { useMotionReady } from "@/providers/motion-ready";
import { CatalogUnavailable } from "@/modules/product-catalog/catalog-notice";
import type { Product } from "@/types/product";
import { filterProducts, readPriceRange } from "@/lib/catalog";
import { gsap, Flip, useGSAP, motion } from "@/lib/gsap";
import { ProductCard } from "@/components/catalog/product-card";
import { PriceFilter } from "@/components/catalog/price-filter";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";

type CatalogURL = { pathname: string; query: string };
const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverReady = () => false;
const sortOptions = [
  ["featured", "Featured"],
  ["price-asc", "Price: low to high"],
  ["price-desc", "Price: high to low"],
  ["name", "Name: A–Z"],
] as const;

// Request-only route reads must never abort the boundary owning native links.
// Mount this null observer only after the matching server/first-client render.
function CatalogURLObserver({ onChange }: { onChange: (url: CatalogURL) => void }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  useLayoutEffect(() => {
    onChange({ pathname, query });
  }, [pathname, query, onChange]);
  return null;
}

function SearchForm({
  initialValue,
  syncKey,
  onSearch,
  ready,
  pending,
}: {
  initialValue: string;
  syncKey: string;
  onSearch: (query: string) => void;
  ready: boolean;
  pending: boolean;
}) {
  // Sync the draft on URL changes without remounting a focused form control.
  const [draft, setDraft] = useState({ syncKey, value: initialValue });
  if (draft.syncKey !== syncKey) setDraft({ syncKey, value: initialValue });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSearch(draft.value.trim());
  };
  return (
    <form role="search" aria-label="Product search" className="catalog-search" onSubmit={submit}>
      <Search size={18} aria-hidden="true" />
      <input
        type="search"
        aria-label="Search products"
        placeholder="Try phones or audio"
        value={draft.value}
        disabled={!ready}
        readOnly={pending}
        onChange={(event) => setDraft({ syncKey, value: event.currentTarget.value })}
      />
      <button type="submit" disabled={!ready} aria-disabled={pending || undefined}>
        Search
      </button>
    </form>
  );
}

function CatalogSummary({
  products,
  query,
  pending,
}: {
  products: Product[];
  query: string;
  pending: boolean;
}) {
  const { openQuickView, ready } = useCommerce();
  const motionReady = useMotionReady();
  const count = useRef<HTMLParagraphElement>(null);
  const lostPreview = useRef(false);
  // A stable ref detaches before a removed preview blurs, not on ordinary
  // re-renders or when the same product survives a history change.
  const previewRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button) lostPreview.current = true;
    };
  }, []);
  useLayoutEffect(() => {
    if (!lostPreview.current) return;
    lostPreview.current = false;
    // Wait for the new count, including the empty state, before announcing it.
    if (document.activeElement === document.body) count.current?.focus({ preventScroll: true });
  });
  return (
    <div className="catalog-summary">
      <p className="result-count" ref={count} tabIndex={-1}>
        {products.length} {products.length === 1 ? "product" : "products"}
        {query ? ` for “${query}”` : " in the edit"}
      </p>
      {products.length > 0 && (
        <div className="product-previews" role="group" aria-label="Preview products">
          <span>Preview</span>
          {products.slice(0, 4).map((product) => (
            <button
              key={product.id}
              ref={previewRef}
              type="button"
              aria-label={`Preview ${product.brand} ${product.name}`}
              aria-haspopup="dialog"
              disabled={!ready || !motionReady || pending}
              onClick={() => openQuickView(product.id)}
            >
              <Image src={product.images[0].src} alt="" width={54} height={54} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Catalog({ initialCategory = "all" }: { initialCategory?: string }) {
  const { products, catalogAvailable } = useCommerce();
  if (!catalogAvailable) return <CatalogUnavailable />;
  return <CatalogListing products={products} initialCategory={initialCategory} />;
}

function CatalogListing({
  products,
  initialCategory,
}: {
  products: Product[];
  initialCategory: string;
}) {
  const hydrated = useSyncExternalStore(subscribeToHydration, clientReady, serverReady);
  const [url, setURL] = useState<CatalogURL | null>(null);
  const ready = url !== null;
  const pathname = url?.pathname || "";
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Each filter commit starts from the applied URL. Gate new commits until it settles,
  // using aria-disabled during the transition so focused controls do not lose focus.
  const canCommit = ready && !pending;
  const [priceReset, setPriceReset] = useState(0);
  const scope = useRef<HTMLDivElement>(null);
  const allProducts = useRef<HTMLButtonElement>(null);
  const layout = useRef<ReturnType<typeof Flip.from> | null>(null);
  const snapshot = useRef<{
    state: ReturnType<typeof Flip.getState> | null;
    cards: HTMLElement[];
    query: string;
  } | null>(null);
  const motionAllowed = useRef(false);
  const queryKey = url?.query || "";
  const searchParams = new URLSearchParams(queryKey);
  const query = searchParams.get("q") || "";
  const category = searchParams.get("category") || initialCategory;
  const brands = [...new Set(products.map((product) => product.brand))].sort();
  // Only an absent or blank brand resets the filter; "All" is an authorable name.
  const brandParam = searchParams.get("brand")?.trim().toLowerCase() ?? "";
  const brand = brands.find((name) => name.toLowerCase() === brandParam) ?? brandParam;
  const unavailableBrand = Boolean(brand) && !brands.includes(brand);
  const sort = sortOptions.find(([value]) => value === searchParams.get("sort"))?.[0] ?? "featured";
  const minPrice = searchParams.get("minPrice")?.trim() ?? "";
  const maxPrice = searchParams.get("maxPrice")?.trim() ?? "";
  const { error: priceError, minPriceMinor, maxPriceMinor } = readPriceRange(minPrice, maxPrice);
  const result = filterProducts(products, {
    query,
    category,
    brand,
    sort,
    minPriceMinor,
    maxPriceMinor,
  });
  const active =
    query || category !== "all" || brand || sort !== "featured" || minPrice || maxPrice;

  useLayoutEffect(() => {
    // Native history restores scroll after the query commit. Keep the focused
    // preview (or its fallback) in view without moving unrelated controls.
    const summary = scope.current?.querySelector(".catalog-summary:focus-within");
    if (!summary) return;
    const frame = requestAnimationFrame(() => {
      if (summary.matches(":focus-within")) summary.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [queryKey]);

  useLayoutEffect(() => {
    // Back/Forward restores the URL's price even if the bounds did not change.
    const resetPrice = () => setPriceReset((version) => version + 1);
    window.addEventListener("popstate", resetPrice);
    return () => window.removeEventListener("popstate", resetPrice);
  }, []);

  useGSAP(
    () => {
      const media = window.matchMedia("(prefers-reduced-motion: reduce)");
      const reset = () => {
        motionAllowed.current = !media.matches;
        snapshot.current = null;
        // Completing Flip restores its measured inline styles, including dimensions.
        layout.current?.progress(1).kill();
        layout.current = null;
      };
      reset();
      media.addEventListener("change", reset);
      return () => {
        media.removeEventListener("change", reset);
        reset();
      };
    },
    { scope },
  );

  useGSAP(
    () => {
      const previous = snapshot.current;
      if (!previous || previous.query !== queryKey) return;
      snapshot.current = null;
      if (!motionAllowed.current) return;
      const cards = [
        ...(scope.current?.querySelectorAll<HTMLElement>("[data-product-card]") || []),
      ];
      // Flip explains moves of retained cards; new categories also need an entrance.
      const retained = cards.filter((card) => previous.cards.includes(card));
      const entering = cards.filter((card) => !previous.cards.includes(card));
      layout.current?.progress(1).kill();
      const transition = gsap.timeline();
      layout.current = transition;
      if (retained.length && previous.state) {
        transition.add(
          Flip.from(previous.state, {
            targets: retained,
            duration: motion.duration.layout,
            ease: motion.ease.control,
            prune: true,
            scale: false,
          }),
          0,
        );
      }
      if (entering.length) {
        transition.fromTo(
          entering,
          { y: 24, scale: 0.985, transformOrigin: "50% 0%" },
          {
            y: 0,
            scale: 1,
            duration: motion.duration.catalogEnter,
            stagger: motion.stagger.details,
            ease: motion.ease.enter,
            clearProps: "transform,transformOrigin",
          },
          0,
        );
        // Mask images only: labels and interactive overlays retain their contrast.
        const images = entering.flatMap((card) => [
          ...card.querySelectorAll(".product-card-visual img"),
        ]);
        if (images.length)
          transition.fromTo(
            images,
            { clipPath: "inset(0 0 8% 0)" },
            {
              clipPath: "inset(0 0 0% 0)",
              duration: motion.duration.catalogEnter,
              stagger: motion.stagger.details,
              ease: motion.ease.enter,
              clearProps: "clipPath",
            },
            0,
          );
      }
    },
    { scope, dependencies: [queryKey, pathname, initialCategory], revertOnUpdate: true },
  );

  const captureLayout = (nextQuery: string) => {
    snapshot.current = null;
    layout.current?.progress(1).kill();
    layout.current = null;
    if (!motionAllowed.current || nextQuery === queryKey) return;
    const cards = [...(scope.current?.querySelectorAll<HTMLElement>("[data-product-card]") || [])];
    snapshot.current = {
      state: cards.length ? Flip.getState(cards) : null,
      cards,
      query: nextQuery,
    };
  };

  const update = (changes: Record<string, string>) => {
    if (!canCommit) return;
    const params = new URLSearchParams(queryKey);
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    if (params.toString() === queryKey) return;
    captureLayout(params.toString());
    startTransition(() =>
      router.push(`${pathname}${params.size ? `?${params}` : ""}`, { scroll: false }),
    );
  };
  const clear = (event: MouseEvent<HTMLButtonElement>) => {
    if (!canCommit) return;
    setPriceReset((version) => version + 1);
    // Clear filters disappears on success. Move focus before it is removed.
    if (document.activeElement === event.currentTarget) allProducts.current?.focus();
    captureLayout(pathname === "/shop" ? "" : "category=all");
    startTransition(() =>
      router.push(pathname === "/shop" ? "/shop" : `${pathname}?category=all`, { scroll: false }),
    );
  };

  return (
    <div ref={scope} className="catalog">
      {hydrated && (
        <Suspense fallback={null}>
          <CatalogURLObserver onChange={setURL} />
        </Suspense>
      )}
      <noscript>
        <p className="option-note">
          Browse the documented demo models below. Interactive filters and shopping require
          JavaScript.
        </p>
      </noscript>
      <SearchForm
        initialValue={query}
        syncKey={queryKey}
        ready={ready}
        pending={pending}
        onSearch={(value) => update({ q: value })}
      />
      <div className="category-chips" aria-label="Product categories">
        {[{ slug: "all", label: "All products" }, ...categoryDefinitions].map((item) => (
          <button
            type="button"
            key={item.slug}
            ref={item.slug === "all" ? allProducts : undefined}
            disabled={!ready}
            aria-disabled={pending || undefined}
            aria-pressed={category === item.slug}
            onClick={() => update({ category: item.slug })}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="catalog-toolbar">
        <CatalogSummary products={result} query={query} pending={!canCommit} />
        <p
          className="visually-hidden catalog-pending-status"
          role="status"
          aria-label="Catalog update status"
          aria-live="polite"
          aria-atomic="true"
        >
          {pending
            ? "Updating catalog…"
            : `Catalog updated — result count: ${result.length} ${result.length === 1 ? "item" : "items"}${
                query ? ` for “${query}”` : " in the edit"
              }`}
        </p>
        <div className="catalog-controls">
          <SlidersHorizontal size={15} aria-hidden="true" />
          <label>
            <span>Brand</span>
            <select
              aria-label="Filter by brand"
              disabled={!ready}
              aria-disabled={pending || undefined}
              value={brand}
              onChange={(event) => update({ brand: event.currentTarget.value })}
            >
              <option value="">All brands</option>
              {unavailableBrand && (
                <option value={brand} disabled>
                  Unavailable brand
                </option>
              )}
              {brands.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Sort products</span>
            <select
              aria-label="Sort products"
              disabled={!ready}
              aria-disabled={pending || undefined}
              value={sort}
              onChange={(event) => update({ sort: event.currentTarget.value })}
            >
              {sortOptions.map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <PriceFilter
        values={priceError ? { minPrice: "", maxPrice: "" } : { minPrice, maxPrice }}
        resetKey={JSON.stringify([pathname, minPrice, maxPrice, priceReset])}
        urlError={priceError}
        ready={ready}
        pending={pending}
        onApply={update}
      />
      <div className="catalog-results" aria-busy={pending}>
        {active && result.length > 0 && (
          <button
            className="clear-filters"
            disabled={!ready}
            aria-disabled={pending || undefined}
            onClick={clear}
          >
            <X size={14} aria-hidden="true" />
            Clear filters
          </button>
        )}
        {result.length ? (
          <div className="product-grid">
            {result.map((product) => (
              <ProductCard product={product} key={product.id} />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <h2>Nothing here. Yet.</h2>
            <p>Try another search or let the whole collection back in.</p>
            <button
              className="pill-link"
              disabled={!ready}
              aria-disabled={pending || undefined}
              onClick={clear}
            >
              Clear filters
            </button>
          </div>
        )}
        {ready && <RouteMotionReady />}
      </div>
    </div>
  );
}
