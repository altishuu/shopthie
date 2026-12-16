import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RouteMotionReady } from "@/components/motion/route-motion-ready";
import { AdminProductsReturn, AdminWorkspace } from "@/modules/staff/admin-workspace";
import { readWorkspaceStaff } from "@/modules/staff/workspace.server";
import { readCatalogHistory, type HistorySearch } from "@/modules/product-catalog/history.server";
import "./history.css";

export const metadata: Metadata = {
  title: "Catalog change history",
  robots: { index: false, follow: false },
};
const path = "/admin/products/history";

async function HistoryContent({ searchParams }: { searchParams: Promise<HistorySearch> }) {
  const staff = await readWorkspaceStaff();
  if (staff.status === "guest") redirect("/login");
  if (staff.status === "mfa_required") redirect("/account/security");
  if (staff.status === "unavailable")
    return <p role="alert">Catalog change history is temporarily unavailable.</p>;
  if (staff.status !== "ready" || staff.entry.role !== "owner")
    return <p role="alert">Catalog change history is not available to this account.</p>;

  const search = await searchParams;
  const history = await readCatalogHistory(staff, search);
  const latest = search.product === undefined && search.revision === undefined;
  return (
    <>
      {history.status === "ready" ? (
        <>
          <p className="identity-description">
            Recorded product updates, newest first. Previous values and account details are not
            shown.
          </p>
          {history.events.length ? (
            <ol aria-label="Catalog changes" className="catalog-history-events">
              {history.events.map(({ product, revision, createdAt, fields }) => (
                <li key={`${product}:${revision}`}>
                  <h2>{product}</h2>
                  <p>
                    Revision {revision} ·{" "}
                    <time dateTime={createdAt}>{createdAt.slice(0, 19).replace("T", " ")} UTC</time>
                  </p>
                  <p>{fields.join(", ")}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p>{latest ? "No catalog changes recorded yet." : "No older catalog changes."}</p>
          )}
        </>
      ) : (
        <p role="alert">
          {history.status === "invalid"
            ? "This catalog history page is invalid."
            : "Catalog change history is temporarily unavailable."}
        </p>
      )}
      {(!latest || (history.status === "ready" && history.next)) && (
        <nav className="identity-links" aria-label="Catalog history pages">
          {!latest && (
            <Link href={path} prefetch={false}>
              Latest changes
            </Link>
          )}
          {history.status === "ready" && history.next && (
            <Link href={{ pathname: path, query: history.next }} prefetch={false}>
              Older changes
            </Link>
          )}
        </nav>
      )}
    </>
  );
}

export default function CatalogHistoryPage({
  searchParams,
}: {
  searchParams: Promise<HistorySearch>;
}) {
  return (
    <AdminWorkspace path={path}>
      <p className="eyebrow">Owner tools</p>
      <h1 id="identity-heading">Catalog change history</h1>
      <Suspense fallback={<p role="status">Checking catalog access…</p>}>
        <HistoryContent searchParams={searchParams} />
        <AdminProductsReturn path={path} />
        <RouteMotionReady />
      </Suspense>
    </AdminWorkspace>
  );
}
