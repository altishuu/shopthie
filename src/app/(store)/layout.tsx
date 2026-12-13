import type { ReactNode } from "react";
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { CommerceProvider, ManagedCatalogHistory } from "@/providers/commerce-provider";
import { CommerceOverlays } from "@/components/cart/commerce-overlays";
import { MotionExperience } from "@/providers/motion-experience";
import { bootVeilCss, noScriptBootFallback } from "@/lib/boot-veil";
import { products } from "@/data/products";
import { catalogMode, readStorefrontCatalog } from "@/modules/product-catalog/server";
import "lenis/dist/lenis.css";
import "./commerce.css";
import "./motion.css";

const commerceProducts = products.map(({ id, variants }) => ({
  id,
  variants: variants.map(({ id, demoStock }) => ({ id, demoStock })),
}));

export default async function StoreLayout({
  children,
  catalogUpdate,
}: {
  children: ReactNode;
  catalogUpdate: ReactNode;
}) {
  const catalog = await readStorefrontCatalog();
  const managed = catalogMode() === "managed";
  return (
    <>
      <style id="shopthie-boot-style">{bootVeilCss}</style>
      <noscript dangerouslySetInnerHTML={noScriptBootFallback} />
      <CommerceProvider catalog={catalog} commerceProducts={commerceProducts} managed={managed}>
        {catalogUpdate}
        {managed && <ManagedCatalogHistory />}
        <MotionExperience>
          <SiteHeader />
          {children}
          <SiteFooter />
        </MotionExperience>
        <CommerceOverlays />
      </CommerceProvider>
    </>
  );
}
