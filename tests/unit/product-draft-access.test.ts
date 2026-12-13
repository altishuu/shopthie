import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import type { IdentityState } from "../../src/modules/identity/types.ts";
import { readDraftAccess } from "../../src/modules/product-catalog/draft-access.ts";
import * as drafts from "../../src/modules/product-catalog/drafts.ts";
import { readStaffEntry } from "../../src/modules/staff/service.ts";

const { parseDraftSave } = drafts;

const actor = (role: "owner" | "admin" | "customer", aal: "aal1" | "aal2" = "aal2") =>
  ({
    status: "active",
    email: "fixture@example.test",
    actor: { userId: "actor", role, status: "active", aal, hasVerifiedMfa: true },
  }) satisfies IdentityState;

const grant =
  (designation: string, user_id = "actor") =>
  async () => [{ user_id, designation }];

test("draft access accepts only verified identity and a live matching designation", async () => {
  assert.deepEqual(await readDraftAccess(actor("admin"), grant("admin")), {
    status: "ready",
    canPublish: false,
  });
  assert.deepEqual(await readDraftAccess(actor("customer"), grant("catalog_manager")), {
    status: "ready",
    canPublish: false,
  });
  assert.deepEqual(await readDraftAccess(actor("owner"), grant("owner")), {
    status: "ready",
    canPublish: true,
  });
  assert.deepEqual(await readDraftAccess(actor("admin"), async () => []), { status: "denied" });
  for (const read of [grant("admin", "other"), grant("owner"), grant("catalog_manager")]) {
    assert.deepEqual(await readDraftAccess(actor("admin"), read), { status: "unavailable" });
  }
  assert.deepEqual(await readDraftAccess(actor("admin", "aal1"), grant("admin")), {
    status: "mfa_required",
  });
});

function draftForm() {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    id: "new-speaker",
    revision: "",
    name: "New speaker",
    description: "",
    brand: "",
    category: "speakers",
  }))
    form.set(key, value);
  return form;
}

test("delegated draft forms reject commerce input rather than forwarding it", () => {
  const form = draftForm();
  assert.equal(parseDraftSave(form, false)?.name, "New speaker");
  form.set("price", "49.99");
  assert.equal(parseDraftSave(form, false), null);
  form.delete("price");
  form.set("stock", "2");
  assert.equal(parseDraftSave(form, false), null);
});

test("draft server rechecks each delegate and never calls the publish RPC for them", async () => {
  const path = new URL("../../src/modules/product-catalog/drafts.server.ts", import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  for (const [role, designation] of [
    ["admin", "admin"],
    ["customer", "catalog_manager"],
  ] as const) {
    let granted = true;
    const calls: { write: boolean; name: string; args: unknown }[] = [];
    const mocks: Record<string, unknown> = {
      "server-only": {},
      "@/modules/identity/server": { getIdentity: async () => actor(role) },
      "@/modules/staff/service": { readStaffEntry },
      "@/platform/supabase/server": {
        createIdentityClient: async (write = false) => ({
          rpc: async (name: string, args: unknown) => {
            calls.push({ write, name, args });
            if (name === "shopthie_catalog_draft_access")
              return { data: granted ? [{ user_id: "actor", designation }] : [] };
            if (name === "shopthie_catalog_draft_save") return { data: "saved" };
            throw new Error("Unexpected RPC");
          },
        }),
      },
      "./draft-access": { readDraftAccess },
      "./drafts": drafts,
      "./server": { catalogMode: () => "managed" },
    };
    const exports = {} as typeof import("../../src/modules/product-catalog/drafts.server.ts");
    new Function("exports", "require", outputText)(exports, (name: string) => {
      assert.ok(Object.hasOwn(mocks, name), name);
      return mocks[name];
    });
    const { writeProductDraft } = exports;
    assert.deepEqual(await writeProductDraft(draftForm(), "save"), {
      status: "saved",
      id: "new-speaker",
    });
    assert.deepEqual(calls[1], {
      write: true,
      name: "shopthie_catalog_draft_save",
      args: {
        p_id: "new-speaker",
        p_revision: null,
        p_name: "New speaker",
        p_description: null,
        p_price_minor: null,
        p_brand: null,
        p_category: "speakers",
        p_demo_stock: null,
      },
    });
    const publish = new FormData();
    publish.set("id", "new-speaker");
    publish.set("revision", "0");
    assert.deepEqual(await writeProductDraft(publish, "publish"), { status: "denied" });
    granted = false;
    assert.deepEqual(await writeProductDraft(draftForm(), "save"), { status: "denied" });
    assert.deepEqual(
      calls.map(({ name }) => name),
      [
        "shopthie_catalog_draft_access",
        "shopthie_catalog_draft_save",
        "shopthie_catalog_draft_access",
        "shopthie_catalog_draft_access",
      ],
    );
  }
});
