# Shopthie

An editorial storefront for premium technology, with separate personal settings and staff operations. Built with Next.js App Router, TypeScript, Tailwind CSS, and Supabase for optional backend features.

## Quick start

Use Node.js 22.18+ and npm. No environment file or Supabase project is needed for the storefront demo.

```sh
npm ci
npm run dev
```

Open the URL printed by Next.js (usually `http://localhost:3000`) and visit `/shop`.

## Workspaces

| Workspace | Entry | What it does |
| --- | --- | --- |
| Shop | `/shop` | Browse collections and products, search, filter, compare, save favorites, and use the bag. Checkout defaults to a demonstration. |
| Settings | `/account` | Signed-in users manage their own profile, addresses and authenticator. When [account saves](docs/backend/accounts/account-wishlist.md) are enabled, eligible customers use the same wishlist in Settings and the shop. Guest saves are imported only on request. |
| Admin / Operations | `/admin` | Eligible Owners and Admins with verified MFA access role-gated customer and audit tools. Staff management and full catalog management are Owner-only. An explicit grant can allow draft editing at `/admin/products/drafts` without granting general operations access or publishing rights. |

Guests opening a private page go to sign-in. Verified Admins and Owners visiting the shop go to Operations; staff who still need MFA go to `/account/security`.

## Environment and demo limits

Use [the example environment file](.env.example) as a reference for an ignored `.env.local` when testing backend features.

| Setting | Behavior |
| --- | --- |
| `SHOPTHIE_CATALOG_MODE` unset or `fixture` | Uses the bundled catalog. Without Supabase configuration, backend-dependent features stay unavailable. |
| `SHOPTHIE_CATALOG_MODE=managed` | Reads the published catalog from Supabase. Set before building a preview and verify the required migrations, capability, and anonymous reads. A failed or invalid snapshot does not fall back to fixtures. |
| `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Required together for backend features. Use a modern publishable key, never a secret or service-role key. |
| `SHOPTHIE_APP_ORIGIN` | Exact app origin for cookie handling. Use HTTPS outside local development; local HTTP requires an explicitly configured loopback origin matching the browser URL. |
| `SHOPTHIE_ACCOUNT_WISHLIST=1` | Also requires managed catalog mode and the backend wishlist capability. |
| `SHOPTHIE_INVENTORY_MODE=live` | Requires managed catalog and enabled `product_catalog` and `inventory` modules. Only counted options can be ordered. |
| `SHOPTHIE_ORDERS=1` | Opt into customer orders at build and runtime. Requires managed catalog, live inventory and the `orders` database module (installed **off**) with its address, identity and audit dependencies. The app flag alone cannot authorize a write. |

Public signup and password recovery are closed in the app; there is no environment override. Keep native provider signup and anonymous sign-ins disabled. Use an already provisioned account to test sign-in.

The default fixture simulates prices and stock. The bag and guest wishlist live in the browser. Demo checkout never places an order, takes payment, reads addresses or clears the bag.

With orders enabled, active verified customers review `/checkout` and explicitly confirm a saved address and pay on delivery. The order records USD cents, with zero additional tax and delivery charges. No online payments or shipping integrations are involved. Use synthetic details only. Ordering requires working browser storage and Web Locks. The browser keeps a random retry key with the bag, never the address or receipt. If confirmation is interrupted, reload **before editing the bag** and check **Your orders** in Settings. Review the matching receipt and remove ordered items, or retry the unchanged bag. A changed bag starts a new attempt. Cancelling a placed order restores stock, not the bag. Disabling the database module closes order access without deleting receipts or undoing ledger entries.

Local verification: `node --test tests/unit/orders.test.ts tests/backend/database-orders.test.ts` and `SHOPTHIE_INVENTORY_BROWSER_TEST=1 SHOPTHIE_ORDERS_BROWSER_TEST=1 npx playwright test --config playwright.catalog.config.ts orders.spec.ts` (synthetic loopback provider only).

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server. |
| `npm run build` | Create a production build. |
| `npm run start -- --hostname 127.0.0.1 --port 3100` | Serve that build locally. Stop other servers in this checkout before rebuilding; they share `.next`. |
| `npm test` | Run unit tests. |
| `npm run test:backend` | Run backend unit and local database fixture tests. |
| `npm run lint` / `npm run typecheck` / `npm run format:check` | Check lint, types, and formatting in the configured source and test files. |
| `npx playwright install chromium --only-shell` | Install the browser runtime for the default end-to-end suite. |
| `npm run test:e2e` / `npm run test:report` | Build and run desktop/mobile Chromium checks on port 3101; open the HTML report separately. |

For visual and performance checks, start the production preview on port 3100 and run `npm run test:visual` or `npm run test:performance` separately. The cross-browser check (`npm run test:browsers`) also requires Firefox and WebKit.

## Architecture

- `src/app/`: App Router pages and layouts for storefront, Settings, sign-in, and Operations.
- `src/components/`, `src/providers/`, and `src/lib/`: storefront UI, browser commerce state, and GSAP/Lenis motion coordination.
- `src/data/`: bundled catalog and image credits. `src/modules/`: backend feature logic. `src/platform/`: Supabase integration and configuration.
- `supabase/migrations/`: database schema and access policies. `tests/`: unit, backend, and browser checks.

## Contributing

Start a fresh branch from the latest `origin/development` and open your pull request against `development`. Only a separately approved release goes from `development` to `main`. See [AGENTS.md](AGENTS.md) for the commands and review steps.

## Further reading

[Browse the documentation by task](docs/README.md) or jump to a guide:

- [Managed catalog setup and behavior](docs/catalog/product-catalog.md) and [local catalog troubleshooting](docs/catalog/catalog-operations.md)
- [Draft editing permissions and Owner grants](docs/catalog/catalog-draft-delegation.md)
- [Account wishlist behavior and gates](docs/backend/accounts/account-wishlist.md) and [public signup and recovery boundaries](docs/backend/accounts/b8-public-account-candidate.md)
- [Supabase setup and historical verification notes](docs/setup/backend-supabase-setup.md)

## Licensing

There is no repository-wide code license file; do not assume the code is licensed for reuse. The bundled photos retain their individual CC BY or CC BY-SA terms. Preserve attribution, source and license links, change notices, and share-alike terms where applicable. See the [photo attribution and license manifest](docs/catalog/asset-manifest.md) and the [Manrope](public/fonts/manrope-LICENSE.txt) and [DM Sans](public/fonts/dm-sans-LICENSE.txt) font licenses. Asset licenses do not imply manufacturer endorsement or blanket clearance of third-party rights.