import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: [
    "product-catalog-managed.spec.ts",
    "product-drafts.spec.ts",
    "account-wishlist.spec.ts",
    "workspaces.spec.ts",
    "work-access.spec.ts",
    "live-inventory.spec.ts",
    "procurement.spec.ts",
    "orders.spec.ts",
    "fulfillment.spec.ts",
    "settings.spec.ts",
  ],
  outputDir: "playwright/.cache/catalog-managed",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    ...devices["iPhone 13"],
    defaultBrowserType: "chromium",
    baseURL: "http://127.0.0.1:3131",
    reducedMotion: "reduce",
  },
  webServer: [
    {
      command: "node tests/e2e-fixtures/product-catalog-provider.ts",
      url: "http://127.0.0.1:3132/test/ready",
      reuseExistingServer: false,
    },
    {
      command: "npm run dev -- --hostname 127.0.0.1 --port 3131",
      url: "http://127.0.0.1:3131",
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:3132",
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_catalog_fixture",
        SHOPTHIE_APP_ORIGIN: "http://127.0.0.1:3131",
        SHOPTHIE_CATALOG_MODE:
          process.env.SHOPTHIE_WORKSPACE_BROWSER_TEST === "1" &&
          process.env.SHOPTHIE_WORKSPACE_CATALOG_MODE === "fixture"
            ? "fixture"
            : "managed",
        SHOPTHIE_ACCOUNT_WISHLIST: process.env.SHOPTHIE_WISHLIST_BROWSER_TEST ?? "0",
        SHOPTHIE_ORDERS: process.env.SHOPTHIE_ORDERS_BROWSER_TEST ?? "0",
        SHOPTHIE_INVENTORY_MODE:
          process.env.SHOPTHIE_INVENTORY_BROWSER_TEST === "1" ? "live" : "demo",
      },
    },
  ],
});
