import type { NextConfig } from "next";

// With a managed catalog, wait for the uncached snapshot before sending HTML.
// A partially prerendered root would hide browseable content behind a JS reveal.
const catalogMode = process.env.SHOPTHIE_CATALOG_MODE ?? "fixture";
const fixtureRendering = catalogMode !== "managed";

const nextConfig: NextConfig = {
  cacheComponents: fixtureRendering,
  partialPrefetching: fixtureRendering,
  // Freeze the non-secret mode into the artifact so a start-time env change
  // cannot silently switch a managed build back to the fixture catalog.
  env: { SHOPTHIE_CATALOG_MODE: catalogMode },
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
