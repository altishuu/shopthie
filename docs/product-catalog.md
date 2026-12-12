# Owner-managed demo catalog

The source catalog still defines product and variant IDs, slugs, brands, categories, images and credits, specifications, and simulated quantity limits. The managed database owns the existing products’ display name, description, USD price (0–9,999,999 cents), and storefront visibility. SQL locks the same existing product row for display and visibility writes, rechecks current Owner capability, compares the expected revision, and commits the change with its private audit record. Unchanged and stale submissions do not write or audit. Catalog audit records identify the actor, product, resulting revision, changed fields (or `hidden`/`restored`), and time; they do not extend the existing operational audit viewer.

Hiding removes a product from catalog presentations and gives its direct URL an HTTP 404. The anonymous managed snapshot returns only the ID and a hidden marker for that previously public product, never its display fields. Missing/invalid snapshots instead show an outage notice. Bag and wishlist IDs remain saved in the browser, but hidden lines do not display or count toward totals. Restore brings them back at the same URL and current price. Hiding is not asset access control: previously distributed content and public source-image credits are not revoked.

## Transition (not a deployment approval)

1. Existing installs and offline previews use `SHOPTHIE_CATALOG_MODE=fixture` (also the unset default). They keep the read-only fixture storefront and cannot save catalog edits through the app.
2. Install the forward migrations only under a separate approval. A1 seeds the original display values and leaves the `product_catalog` edit capability **disabled**. A2 adds visibility without enabling that capability. Do not use A2’s hide control while any A1-serving build is live: A1 interprets a filtered legacy response as an incomplete catalog. No existing migration is changed.
3. Build with `SHOPTHIE_CATALOG_MODE=managed`. This mode is embedded in the build; changing it requires rebuilding. Verify catalog parity and anonymous listing/detail access before enabling `product_catalog` in the private module registry. Do not enable writes while any fixture-serving deployment can still serve the storefront. The managed build uses blocking, request-time rendering for the shared catalog snapshot so browsers can navigate and read it without JavaScript. The default fixture build keeps Cache Components and partial prefetching.
4. Once editing is enabled, do **not** return to fixture mode or an older fixture-only build as a rollback. Disable the edit capability if needed, but keep managed reads on the current data. If the migration, backend configuration, or complete valid dataset is unavailable, listing, details, wishlist, bag and checkout do not show fallback values or totals. They show a generic retry notice; the browser's saved IDs are not discarded. Staff and account authority are independent of the public catalog result.

Managed HTML and ordinary storefront links read an uncached snapshot on each route request. A parallel page slot updates the shared header, listings, saved-commerce views and overlays without resetting the browser's saved state. Back and Forward revalidate after restoring the cached route. An idle tab does not receive live updates; a successful edit refreshes the editing tab. No purchases, orders or payments are created.

## Local verification only

```sh
node --test tests/unit/product-catalog.test.ts tests/backend/database-product-catalog.test.ts
SHOPTHIE_CATALOG_BROWSER_TEST=1 npx --no-install playwright test --config playwright.catalog.config.ts
```

The browser config starts a loopback-only, in-memory provider fixture with synthetic identities and applies the actual SQL to PGlite. This exercises the app's provider adapter, server action, and database gates together; it does not validate native hosted Auth/PostgREST or authorize hosted operations.
