import "server-only";
import { refresh } from "next/cache";
import { SettingsPrivacy } from "@/modules/identity/components/settings-privacy";
import { staffSubjectPattern } from "@/modules/staff-management/policy";
import type { StaffEntry } from "@/modules/staff/types";
import { readScopedCatalogAccess, readWorkspaceManagement } from "@/modules/staff/workspace.server";
import { createIdentityClient } from "@/platform/supabase/server";
import { liveInventory } from "./server";
import { decodeInventory, parseCount } from "./inventory";
import type { CatalogSaveResult } from "./service";
import { InventoryForm } from "./inventory-form";

async function authorize({ role, subject }: StaffEntry) {
  if (!liveInventory()) return null;
  try {
    if (role === "admin") {
      const access = await readScopedCatalogAccess();
      if (!access?.grants.inventory || access.subject !== subject) return null;
      return { p_session: access.session, p_generation: access.grants.inventory };
    }
    const owner = await readWorkspaceManagement();
    if (owner.status !== "ready" || owner.subject !== subject) return null;
    const { data, error } = await (await createIdentityClient()).auth.getClaims();
    const claims = data?.claims;
    if (
      error ||
      claims?.sub !== subject ||
      typeof claims.session_id !== "string" ||
      !staffSubjectPattern.test(claims.session_id)
    )
      return null;
    return { p_session: claims.session_id, p_generation: 0 };
  } catch {
    return null;
  }
}
type Proof = NonNullable<Awaited<ReturnType<typeof authorize>>>;
async function load(proof: Proof) {
  try {
    const { data, error } = await (
      await createIdentityClient()
    ).rpc("shopthie_inventory_editor", proof);
    return error ? null : decodeInventory(data);
  } catch {
    return null;
  }
}
async function current(actor: StaffEntry, bound: Proof) {
  const access = await authorize(actor);
  return access?.p_session === bound.p_session && access.p_generation === bound.p_generation;
}
export async function Inventory({ actor }: { actor: StaffEntry }) {
  const access = await authorize(actor);
  if (!access)
    return (
      <p role="alert">
        Inventory is not available to this account. Owners need a recent authenticator check.
      </p>
    );
  const rows = await load(access);
  if (!rows) return <p role="alert">Inventory is unavailable. Reload to check access.</p>;
  const proof = access;
  async function checkAction() {
    "use server";
    return (await current(actor, proof)) && !!(await load(proof));
  }
  async function saveAction(form: FormData): Promise<CatalogSaveResult> {
    "use server";
    try {
      if (!(await current(actor, proof))) return "denied";
      const change = parseCount(form);
      if (!change) return "invalid";
      const { data, error } = await (
        await createIdentityClient(true)
      ).rpc("shopthie_inventory_adjust", { ...proof, ...change });
      if (error) return error.code === "42501" ? "denied" : "unavailable";
      if (data === "saved") refresh();
      return data === "saved" || data === "stale" || data === "invalid" || data === "unchanged"
        ? data
        : "unavailable";
    } catch {
      return "unavailable";
    }
  }
  return (
    <SettingsPrivacy
      key={`${actor.subject}:${proof.p_session}:${proof.p_generation}`}
      verifyOnMount
      checkAction={checkAction}
    >
      <InventoryForm rows={rows} saveAction={saveAction} />
    </SettingsPrivacy>
  );
}
