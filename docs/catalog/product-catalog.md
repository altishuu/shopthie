# Owner-managed demo catalog

For the original seven products, the source catalog defines product and variant IDs, slugs, brands, categories, images and credits, verified specification values, and simulated quantity limits. The managed database owns display name, description, one USD price per product (0–9,999,999 cents), product visibility, and which verified headphone fields are listed. SQL locks the same product row for all three kinds of edit, rechecks current Owner capability, compares the expected revision, and commits the change with its private audit record. Unchanged and stale submissions do not write or audit. Catalog audit records identify the actor, product, resulting revision, changed fields (or `hidden`/`restored`/`published`), and time; they do not extend the existing operational audit viewer.

Hiding removes a product from catalog presentations and gives its direct URL an HTTP 404. The anonymous managed snapshot returns only the ID and a hidden marker for that previously public product, never its display fields. Missing/invalid snapshots instead show an outage notice. Bag and wishlist IDs remain saved in the browser, but hidden lines do not display or count toward totals. Restore brings them back at the same URL and current price. Hiding is not asset access control: previously distributed content and public source-image credits are not revoked.

## Headphone specifications

AirPods Max and QuietComfort 25 share the keys `chip`, `noise_control`, and `battery`. The effective storefront model exposes these in `Product.headphoneSpecifications` for `category === "headphones"`; `null` means “Not listed”, not “No”. The only values come from the existing [source-checked claims](specification-sources.md). Non-headphone specifications keep their existing format. Variant IDs and simulated stock are unchanged.

The Owner may list or unlist each already-verified value, including on a hidden product. There is no free-text specification editor or general variant management. The database stores only the omitted keys; an omitted value is an editorial choice, not a privacy control. Audit entries use `specification.<key>` for the fields that changed.

## Storefront filters

The `/shop` and collection listings share `brand`, `minPrice`, and `maxPrice` query parameters with the existing `q`, `category`, and `sort` controls. Price bounds are optional, inclusive USD amounts with up to two decimal places. They compare the current displayed catalog price in cents. Changes add a browser history entry. Invalid price ranges apply neither bound; the other filters still work. A brand that is no longer available stays visible as an unavailable selection until changed or cleared. These interactive filters require JavaScript, as before.

There is no headphone specification filter: the two models list noise control, while chip and battery listings are too sparse and are not comparable facets. An unlisted specification is not evidence of a missing feature.

## Catalog overview

In managed mode, **Products** starts with a read-only overview for the same verified Owner who can open the editor. It counts visible and hidden products, names the hidden products, and identifies verified headphone specifications that are set to “Not listed” on visible products. It does not treat unsourced values as omissions or recommend restoring a product. Use **Go to product editor** and select the matching name and ID to review those settings. The overview uses the same saved snapshot as the editor and updates after a successful save. An unavailable or invalid read shows the editor’s unavailable message, not zero counts or fixture data.

## Catalog change history

In managed mode, **Products → Catalog change history** shows up to 20 recorded revisions at a time, newest first. Only the product ID, resulting revision, changed field labels (including hide/restore), and recorded UTC time are shown. Actor identifiers, account details, and before/after values are not returned. The history is read-only and separate from the operational audit viewer.

The forward A7 migration reads the existing private catalog audit table; it does not change its records, enable the catalog, or grant direct table access. Each page requires the same live Owner, MFA, and catalog permission checks as the editor. **Older changes** continues after the last visible revision; **Latest changes** starts again at the newest records.

## Featured collections

In managed mode, **Products → Featured collections** lets the verified Owner select up to four existing collections and order their cards on the home page. Removing a card from the home page doesn’t remove its category from navigation, change product membership, or change any category or product URL or ID. The original four-card order is seeded by the forward migration and remains the fixture-mode default. Saving an empty selection is supported.

The public read returns only the ordered category slugs. The home page uses the visible catalog snapshot to skip empty categories and leaves out a card’s product imagery and copy when that specific product is hidden. If either read is unavailable, the home page offers the shop link without substituting fixture cards. The editor uses the existing live Owner/MFA/catalog permission and rejects stale revisions. This setting is separate from product change history; no category or product records are edited.

## Product drafts

In managed mode, **Products → Product drafts** lets the verified Owner reserve an unused URL slug, save incomplete details, and preview the saved revision privately. The slug is also the product ID and never changes after saving. Drafts are absent from public listings, direct product routes, and commerce until publication. A stale preview must be reopened before it can publish.

Publishing requires a name, brand, description, one existing category, an explicit USD display price and an explicit simulated quantity limit. The existing models use a maximum of five simulated units, so an Owner chooses 0–5 for the single **Standard** option; zero makes it unavailable for the demo bag. No real inventory, specification, or configuration claims are generated. Preview and storefront use the same local, labeled placeholder instead of a photograph. There are no uploads or variant editing in this workflow.

Publication atomically creates the public catalog entry and its private `published` history record. Use the existing product editor to change display fields or hide and restore a published product at the same URL. New IDs work with guest saved items and the existing account wishlist visibility gate; saved browser data still contains only IDs and quantities.

## Variant inventory (off by default)

`20261217081000_inventory.sql` creates a disabled `inventory` module. It grants no assignments and seeds no counts. Activation is a separate decision: it requires enabled `product_catalog` and `inventory` database modules plus a build with `SHOPTHIE_CATALOG_MODE=managed` and `SHOPTHIE_INVENTORY_MODE=live`. Unset inventory mode means `demo`. The build rejects unknown inventory modes and live + fixture. A live build with missing or disabled inventory shows an outage, not demo allowances. A demo build ignores live counts; don't mix modes once relying on them. Disabling inventory stops the RPCs without deleting history.

**Products → Inventory** (`/admin/products/inventory`) shows one stock pool per product and option, including hidden products. The Owner needs catalog access and a recent authenticator check; an Admin needs the independent Inventory assignment and a current verified session. Employment, draft access, publication and pricing never confer this access. Counts start at zero, including the Standard option on publication. A draft's demo quantity has no effect here.

Enter a whole **balance**, not a delta (0–999,999), and choose initial count, received, correction or damaged. Each changed count appends a revision under the product lock. The private ledger records actor, time and reason; the editor shows the five latest changes for the selected option without actor IDs. Stale or unchanged submissions append nothing. Reload after conflict or an uncertain result rather than retrying blindly.

The public snapshot caps each visible option at five and omits stock on tombstones. Excess or unavailable quantities remain saved until edited or removed and don't contribute to preview totals. Saving a favorite does not depend on stock. Neither a bag nor demo checkout reserves or deducts units. An idle page may be stale. Any future order writer must recheck publication, visibility and uncapped balances under the same product locks, in stable order, and commit its deductions and idempotent order together.

## Transition (not a deployment approval)

1. Existing installs and offline previews use `SHOPTHIE_CATALOG_MODE=fixture` (also the unset default). They keep the read-only fixture storefront and cannot save catalog edits through the app.
2. Install the forward migrations only under a separate approval. A1 seeds the original display values and leaves the `product_catalog` edit capability **disabled**. A2 adds visibility and A4 adds specification publication settings without enabling that capability. Do not hide products while any A1 build serves traffic, or unlist specifications while any pre-A4 build serves traffic: the older endpoints cannot apply those display choices. No existing migration is changed.
3. Build with `SHOPTHIE_CATALOG_MODE=managed`. This mode is embedded in the build; changing it requires rebuilding. Verify catalog parity and anonymous listing/detail access before enabling `product_catalog` in the private module registry. Do not enable writes while any fixture-serving deployment can still serve the storefront. The managed build uses blocking, request-time rendering for the shared catalog snapshot so browsers can navigate and read it without JavaScript. The default fixture build keeps Cache Components and partial prefetching.
4. Once editing is enabled, do **not** roll back to a build that ignores any applied display choices. Apply the same rule before changing the featured home page order: verify the A6 migration and compatible build first. The A3 migration supplies `shopthie_catalog_snapshot_v3`; apply it before a compatible managed build uses that endpoint. Do not publish while a pre-A3 build can serve traffic: those builds reject new IDs. Disable the edit capability if needed, but keep managed reads on the current data. If the migration, backend configuration, or complete valid dataset is unavailable, listing, details, wishlist, bag and checkout do not show fallback values or totals. They show a generic retry notice; the browser's saved IDs are not discarded. Staff and account authority are independent of the public catalog result.

Managed HTML and ordinary storefront links read an uncached snapshot on each route request. A parallel page slot updates the shared header, listings, saved-commerce views and overlays without resetting the browser's saved state. Back and Forward revalidate after restoring the cached route. An idle tab does not receive live updates; a successful edit refreshes the editing tab. No purchases, orders or payments are created.

## Local verification only

```sh
node --test tests/unit/product-catalog.test.ts tests/backend/database-product-catalog.test.ts
node --test tests/unit/inventory.test.ts tests/backend/database-inventory.test.ts
python3 -B tests/backend/inventory-concurrency.py # signed packages as in work-access-concurrency.py
SHOPTHIE_INVENTORY_BROWSER_TEST=1 SHOPTHIE_WORKSPACE_BROWSER_TEST=1 SHOPTHIE_WISHLIST_BROWSER_TEST=1 npx --no-install playwright test -c playwright.catalog.config.ts tests/e2e/live-inventory.spec.ts tests/e2e/work-access.spec.ts -g 'live-inventory|Live inventory|isolated Inventory'
SHOPTHIE_CATALOG_BROWSER_TEST=1 npx --no-install playwright test --config playwright.catalog.config.ts
```

The browser config starts a loopback-only, in-memory provider fixture with synthetic identities and applies the actual SQL to PGlite. This exercises the app's provider adapter, server action, and database gates together; it does not validate native hosted Auth/PostgREST or authorize hosted operations.
