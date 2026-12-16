import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getCollection } from "@/lib/catalog";
import { standardVariantLabel, validProductSlug } from "@/lib/catalog-product-identity";
import { formatMoney } from "@/lib/money";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminProductsReturn, AdminWorkspace } from "@/modules/staff/admin-workspace";
import { DraftFieldsForm, PublishDraftForm } from "@/modules/product-catalog/draft-forms";
import {
  draftPath,
  draftsPath,
  missingDraftFields,
  type ProductDraft,
} from "@/modules/product-catalog/drafts";
import { getProductDraftAccess, readProductDrafts } from "@/modules/product-catalog/drafts.server";
import { productImagePlaceholder } from "@/modules/product-catalog/service";

import { DraftScreenHeading } from "./draft-focus";
import "./drafts.css";

export const metadata: Metadata = {
  title: "Product drafts",
  robots: { index: false, follow: false },
};

type Search = Record<string, string | string[] | undefined>;

function DraftPreview({ draft, canPublish }: { draft: ProductDraft; canPublish: boolean }) {
  const missing = missingDraftFields(draft);
  const { src, alt, width, height } = productImagePlaceholder;
  return (
    <section className="catalog-draft-preview" aria-labelledby="draft-preview-heading">
      <p className="eyebrow">Private preview · Not published</p>
      <DraftScreenHeading screen={`preview:${draft.id}`} id="draft-preview-heading">
        {draft.name ?? "Unnamed product"}
      </DraftScreenHeading>
      <Image src={src} alt={alt} width={width} height={height} />
      <dl>
        <dt>Public URL after publishing</dt>
        <dd>/products/{draft.id}</dd>
        <dt>Brand</dt>
        <dd>{draft.brand ?? "Not set"}</dd>
        <dt>Category</dt>
        <dd>{getCollection(draft.category ?? "")?.label ?? "Not set"}</dd>
        <dt>Display price (USD)</dt>
        <dd>{draft.priceMinor === null ? "Not set" : formatMoney(draft.priceMinor)}</dd>
        <dt>Demo option</dt>
        <dd>{standardVariantLabel}</dd>
        <dt>Demo quantity limit</dt>
        <dd>{draft.demoStock ?? "Not set"}</dd>
      </dl>
      <p className="catalog-draft-description">{draft.description ?? "No description saved."}</p>
      {!canPublish ? (
        <p>Only the Owner can set price or demo quantity and publish this draft.</p>
      ) : missing.length > 0 ? (
        <>
          <p>Complete these fields before publishing:</p>
          <ul>
            {missing.map((field) => (
              <li key={field}>{field}</li>
            ))}
          </ul>
        </>
      ) : (
        <PublishDraftForm key={draft.revision} id={draft.id} revision={draft.revision} />
      )}
      <nav className="identity-links" aria-label="Draft navigation">
        <Link href={draftPath(draft.id)} prefetch={false}>
          Edit draft
        </Link>
        <Link href={draftsPath} prefetch={false}>
          All drafts
        </Link>
      </nav>
    </section>
  );
}

async function DraftContent({ search }: { search: Promise<Search> }) {
  const access = await getProductDraftAccess();
  if (access.status === "guest") redirect("/login");
  if (access.status === "mfa_required") redirect("/account/security");
  if (access.status !== "ready")
    return <p role="alert">Catalog editing is not available to this account.</p>;
  const { canPublish } = access;
  const drafts = await readProductDrafts(access);
  if (!drafts) return <p role="alert">Product drafts are unavailable.</p>;
  const { draft: id, view } = await search;
  if (id !== undefined || view !== undefined) {
    const draft = validProductSlug(id) && drafts.find((item) => item.id === id);
    if (!draft || (view !== undefined && view !== "preview"))
      return (
        <>
          <DraftScreenHeading screen="unavailable">Draft unavailable</DraftScreenHeading>
          <p role="alert">This draft is not available. It may already have been published.</p>
          <nav className="identity-links" aria-label="Draft navigation">
            <Link href={draftsPath} prefetch={false}>
              All drafts
            </Link>
          </nav>
        </>
      );
    if (view === "preview") return <DraftPreview draft={draft} canPublish={canPublish} />;
    return (
      <>
        <DraftScreenHeading screen={`edit:${draft.id}`}>Edit draft</DraftScreenHeading>
        <DraftFieldsForm
          key={`${draft.id}:${draft.revision}`}
          draft={draft}
          canSetCommerce={canPublish}
        />
        <nav className="identity-links" aria-label="Draft navigation">
          <Link href={draftsPath} prefetch={false}>
            All drafts
          </Link>
        </nav>
      </>
    );
  }
  return (
    <>
      <DraftScreenHeading screen="list">Saved drafts</DraftScreenHeading>
      {drafts.length ? (
        <ul className="catalog-draft-list">
          {drafts.map((draft) => (
            <li key={draft.id}>
              <Link
                className="identity-text-link"
                href={draftPath(draft.id, true)}
                prefetch={false}
              >
                {draft.name ?? "Unnamed product"}
              </Link>
              <span>{draft.id}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p>No saved drafts.</p>
      )}
      <h2>Create a draft</h2>
      <p className="identity-description">
        {canPublish
          ? "Start with a URL slug. You can leave other fields blank until you are ready to publish."
          : "Start with a URL slug. The Owner sets price and demo quantity and publishes the product."}
      </p>
      <DraftFieldsForm canSetCommerce={canPublish} />
    </>
  );
}

export default function ProductDraftsPage({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <AdminWorkspace path="/admin/products/drafts">
      <p className="eyebrow">Catalog workspace</p>
      <h1 id="identity-heading">Product drafts</h1>
      <Suspense fallback={<p role="status">Checking catalog access…</p>}>
        <DraftContent search={searchParams} />
        <AdminProductsReturn path={draftsPath} />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
