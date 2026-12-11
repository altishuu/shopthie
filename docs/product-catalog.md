# A1: Owner-managed demo catalog

The source catalog still defines product and variant IDs, slugs, brands, categories, images and credits, specifications, and simulated quantity limits. The managed database owns **only** the existing products' display name, description, and USD price (0–9,999,999 cents). The action and database validate independently; SQL locks an existing row, rechecks current Owner capability, compares the expected revision, and commits the edit with its private audit record. Unchanged and stale submissions do not write or audit. Catalog audit records identify the actor, product, resulting revision, changed fields, and time; they do not extend the existing operational audit viewer.

## Transition (not a deployment approval)

1. Existing installs and offline previews use `SHOPTHIE_CATALOG_MODE=fixture` (also the unset default). They keep the read-only fixture storefront and cannot save catalog edits through the app.
2. Install the new forward migration only under a separate approval. It seeds the original display values, provides an anonymous public read that returns no revisions or audit data, and leaves the `product_catalog` edit capability **disabled**. No existing migration is changed.
3. Build with `SHOPTHIE_CATALOG_MODE=managed`. This mode is embedded in the build; changing it requires rebuilding. Verify catalog parity and anonymous listing/detail access before enabling `product_catalog` in the private module registry. Do not enable writes while any fixture-serving deployment can still serve the storefront. The managed build uses blocking, request-time rendering for the shared catalog snapshot so browsers can navigate and read it without JavaScript. The default fixture build keeps Cache Components and partial prefetching.
4. Once editing is enabled, do **not** return to fixture mode or an older fixture-only build as a rollback. Disable the edit capability if needed, but keep managed reads on the current data. If the migration, backend configuration, or complete valid dataset is unavailable, listing, details, wishlist, bag and checkout do not show fallback values or totals. They show a generic retry notice; the browser's saved IDs are not discarded. Staff and account authority are independent of the public catalog result.

Managed HTML gets one uncached snapshot for the document. Client navigation uses the same snapshot for listing, detail, overlays, and totals; a full reload picks up another session's saved changes. A successful edit also requests a refresh of the editing tab. No purchases, orders or payments are created.

## Local verification only

```sh
node --test tests/unit/product-catalog.test.ts tests/backend/database-product-catalog.test.ts
SHOPTHIE_CATALOG_BROWSER_TEST=1 npx --no-install playwright test --config playwright.catalog.config.ts
```

The browser config starts a loopback-only, in-memory provider fixture with synthetic identities and applies the actual SQL to PGlite. This exercises the app's provider adapter, server action, and database gates together; it does not validate native hosted Auth/PostgREST or authorize hosted operations.
