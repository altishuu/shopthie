import "server-only";
import { refresh } from "next/cache";
import Link from "next/link";
import { liveInventory } from "@/modules/product-catalog/server";
import { SettingsPrivacy } from "@/modules/identity/components/settings-privacy";
import { readScopedCatalogAccess } from "@/modules/staff/workspace.server";
import { createIdentityClient } from "@/platform/supabase/server";
import { readSelection, parseOperation, type Operation, type Result } from "./catalog";
import { ScopedEditor } from "./components/scoped-editor";
import { adminScopes, type WorkAccess } from "./policy";
import "@/app/staff-management.css";

async function Tool({ entry, scope }: { entry: WorkAccess; scope: Operation }) {
  const generation = entry.grants[scope];
  if (!generation) return null;
  const proof = { p_session: entry.session, p_generation: generation };
  const subject = entry.subject;
  async function saveAction(form: FormData): Promise<Result> {
    "use server";
    try {
      const access = await readScopedCatalogAccess();
      if (
        !access ||
        access.session !== proof.p_session ||
        access.subject !== subject ||
        access.grants[scope] !== proof.p_generation
      )
        return "denied";
      const edit = parseOperation(scope, form);
      if (!edit) return "invalid";
      const client = await createIdentityClient(true);
      const { data, error } = await client.rpc(edit.rpc, { ...proof, ...edit.args });
      if (error) return error.code === "42501" ? "denied" : "unavailable";
      if (data === "saved") refresh();
      return data === "saved" ||
        data === "unchanged" ||
        data === "invalid" ||
        data === "incomplete" ||
        data === "stale"
        ? data
        : "unavailable";
    } catch {
      return "unavailable";
    }
  }
  const title = { copy: "Product copy", pricing: "Pricing", publish: "Publishing" }[scope];
  let rows = null;
  try {
    const client = await createIdentityClient();
    const { data, error } = await client.rpc("shopthie_work_catalog", { ...proof, p_scope: scope });
    if (!error) rows = readSelection(scope, data);
  } catch {
    /* A failed scope never falls back to Owner data. */
  }
  return (
    <section className="identity-form" aria-label={title}>
      <h2>{title}</h2>
      {rows ? (
        <ScopedEditor key={generation} scope={scope} rows={rows} saveAction={saveAction} />
      ) : (
        <p role="alert">This tool is unavailable. Reload to check access.</p>
      )}
    </section>
  );
}
export async function ScopedProducts() {
  const entry = await readScopedCatalogAccess();
  if (!entry) return <p role="alert">Catalog editing is not available to this account.</p>;
  const { subject, session, grants } = entry;
  async function checkAction() {
    "use server";
    const fresh = await readScopedCatalogAccess();
    return (
      !!fresh &&
      fresh.session === session &&
      fresh.subject === subject &&
      adminScopes.every((scope) => fresh.grants[scope] === grants[scope])
    );
  }
  return (
    <SettingsPrivacy key={subject} verifyOnMount checkAction={checkAction}>
      <p className="identity-description">
        Only your assigned permissions are shown. Each section saves separately. Changing the
        selection discards unsaved edits in that section.
      </p>
      <Tool entry={entry} scope="copy" />
      <Tool entry={entry} scope="pricing" />
      <Tool entry={entry} scope="publish" />
      {entry.grants.inventory && (
        <section className="identity-form" aria-label="Inventory">
          <h2>Inventory</h2>
          <p>Inventory permission active.</p>
          {liveInventory() ? (
            <Link className="text-link" href="/admin/products/inventory" prefetch={false}>
              Manage inventory
            </Link>
          ) : (
            <p>Stock controls are off in demo mode.</p>
          )}
        </section>
      )}
      {entry.grants.procurement && liveInventory() && (
        <section className="identity-form" aria-label="Procurement">
          <h2>Suppliers and receiving</h2>
          <p>Manage private sourcing, purchase orders and receipts.</p>
          <Link className="text-link" href="/admin/procurement" prefetch={false}>
            Manage suppliers and receiving
          </Link>
        </section>
      )}
    </SettingsPrivacy>
  );
}
