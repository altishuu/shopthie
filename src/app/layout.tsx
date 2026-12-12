import type { Metadata } from "next";
import localFont from "next/font/local";
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { CommerceProvider } from "@/providers/commerce-provider";
import { CommerceOverlays } from "@/components/cart/commerce-overlays";
import { MotionExperience } from "@/providers/motion-experience";
import { bootVeilCss, noScriptBootFallback } from "@/lib/boot-veil";
import { products } from "@/data/products";
import { readStorefrontCatalog } from "@/modules/product-catalog/server";
import type { Product } from "@/types/product";
import "lenis/dist/lenis.css";
import "./globals.css";
import "./commerce.css";
import "./motion.css";

const display = localFont({
  src: "../../public/fonts/manrope-latin.woff2",
  variable: "--font-display",
  display: "swap",
  weight: "200 800",
});
const body = localFont({
  src: "../../public/fonts/dm-sans-latin.woff2",
  variable: "--font-body",
  display: "swap",
  weight: "100 1000",
});

export const metadata: Metadata = {
  title: { default: "Shopthie — Technology, thoughtfully chosen.", template: "%s · Shopthie" },
  description:
    "A considered edit of sound, connection, and everyday technology. Explore Shopthie’s interactive frontend demonstration.",
  robots: { index: false, follow: false },
};

const commerceProducts = products.map(({ id, variants }) => ({
  id,
  variants: variants.map(({ id, demoStock }) => ({ id, demoStock })),
}));

function StoreShell({
  catalog,
  children,
}: {
  catalog: Product[] | null;
  children: React.ReactNode;
}) {
  return (
    <CommerceProvider catalog={catalog} commerceProducts={commerceProducts}>
      <MotionExperience>
        <SiteHeader />
        {children}
        <SiteFooter />
      </MotionExperience>
      <CommerceOverlays />
    </CommerceProvider>
  );
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const catalog = await readStorefrontCatalog();
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <head>
        <style id="shopthie-boot-style">{bootVeilCss}</style>
        <noscript dangerouslySetInnerHTML={noScriptBootFallback} />
      </head>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <StoreShell catalog={catalog}>{children}</StoreShell>
      </body>
    </html>
  );
}
