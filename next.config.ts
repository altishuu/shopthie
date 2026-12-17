import type { NextConfig } from "next";

// With a managed catalog, wait for the uncached snapshot before sending HTML.
// A partially prerendered root would hide browseable content behind a JS reveal.
const catalogMode = process.env.SHOPTHIE_CATALOG_MODE ?? "fixture";
const fixtureRendering = catalogMode !== "managed";
const inventoryMode = process.env.SHOPTHIE_INVENTORY_MODE ?? "demo";
if (inventoryMode !== "demo" && (inventoryMode !== "live" || fixtureRendering)) {
  throw new Error("Inventory must be demo, or live with a managed catalog.");
}
const orders = process.env.SHOPTHIE_ORDERS ?? "0";
if (orders !== "0" && (orders !== "1" || inventoryMode !== "live")) {
  throw new Error(
    "Orders require SHOPTHIE_ORDERS=1 with managed catalog and live inventory, or 0 for demo checkout.",
  );
}

const nextConfig: NextConfig = {
  cacheComponents: fixtureRendering,
  partialPrefetching: fixtureRendering,
  // Freeze the non-secret mode into the artifact so a start-time env change
  // cannot silently switch a managed build back to the fixture catalog.
  env: {
    SHOPTHIE_CATALOG_MODE: catalogMode,
    SHOPTHIE_INVENTORY_MODE: inventoryMode,
    SHOPTHIE_ORDERS: orders,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
