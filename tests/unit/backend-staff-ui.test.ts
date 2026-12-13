import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { adminTaskLinks, readAdminTasks } from "../../src/modules/staff/workspace-tasks.ts";

const require = createRequire(import.meta.url);
const root = new URL("../../", import.meta.url);
type Tree = { type: unknown; props: Record<string, unknown> };
const logout = async () => {};

function load(relative: string, mocks: Record<string, unknown>) {
  const source = ts.transpileModule(readFileSync(new URL(relative, root), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(source, {
    exports,
    require: (id: string) => (id in mocks ? mocks[id] : require(id)),
  });
  return exports;
}
const commonMocks = {
  "@/components/motion/route-motion-ready": { RouteMotionReady: "ready-marker" },
  "@/modules/identity/actions": { logoutAction: logout },
  "next/link": { default: "a" },
  "next/navigation": {
    redirect: (url: string) => {
      throw new Error(`redirect:${url}`);
    },
  },
};

function pages(staff: unknown) {
  let calls = 0;
  const readWorkspaceStaff = async () => (++calls, staff);
  const ready = { status: "ready", subject: "fixture-self-staff" } as const;
  const workspace = load("src/modules/staff/workspace.server.ts", {
    "server-only": {},
    "@/modules/staff/server": { getStaffPageState: readWorkspaceStaff },
    "@/modules/customer-lookup/server": { getCustomerLookupPageState: async () => ready },
    "@/modules/audit-view/server": { getAuditViewPageState: async () => ready },
    "@/modules/staff-management/server": { getStaffManagementPageState: async () => ready },
    "@/modules/product-catalog/server": {
      catalogMode: () => "managed",
      readCatalogEditor: async () => [],
    },
    "./workspace-tasks": { readAdminTasks },
  });
  const shell = load("src/modules/identity/components/identity-shell.tsx", {
    ...commonMocks,
    "@/app/identity.css": {},
  });
  const chrome = load("src/modules/staff/admin-workspace.tsx", {
    ...commonMocks,
    "@/modules/identity/components/identity-shell": shell,
    "./workspace-tasks": { adminTaskLinks },
    "./workspace.server": workspace,
  });
  const overview = load("src/app/(staff)/admin/page.tsx", {
    ...commonMocks,
    "@/modules/staff/admin-workspace": chrome,
    "@/modules/staff/workspace.server": workspace,
  });
  return { overview, chrome, calls: () => calls };
}

const readyStaff = (role: "owner" | "admin") => ({
  status: "ready",
  entry: { subject: "fixture-self-staff", role },
});
const render = <Result>(tree: Tree) => (tree.type as (props: Tree["props"]) => Result)(tree.props);
const firstBodyChild = (page: Tree) => (page.props.children as Tree).props.children as [Tree, Tree];
const body = (page: Tree) => render<Promise<Tree>>(firstBodyChild(page)[0]);
const navigation = (page: Tree) => {
  const shell = render<Tree>(page);
  const sidebar = (shell.props.workspace as { sidebar: Tree }).sidebar;
  return render<Promise<Tree | null>>(sidebar.props.children as Tree);
};

function elements(node: unknown, type: unknown): Tree[] {
  if (Array.isArray(node)) return node.flatMap((child) => elements(child, type));
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const tree = node as Tree;
  return [...(tree.type === type ? [tree] : []), ...elements(tree.props.children, type)];
}

const overviewPage = (overview: Record<string, unknown>) => (overview.default as () => Tree)();

test("Account shell exposes four sections, marks the exact current page, and keeps ordinary auth separate", () => {
  const { IdentityShell } = load("src/modules/identity/components/identity-shell.tsx", {
    ...commonMocks,
    "@/app/identity.css": {},
  }) as { IdentityShell: (props: Record<string, unknown>) => Tree };
  for (const path of ["/account/addresses", "/account/wishlist"]) {
    const shell = IdentityShell({ workspace: { kind: "account", path }, children: null });
    const [, accountNav] = elements(shell, "aside")[0].props.children as [Tree, Tree];
    const workspaceLinks = elements(render<Tree>((accountNav.props.children as Tree[])[0]), "a");
    assert.deepEqual(
      workspaceLinks.map(({ props }) => props.href),
      ["/account", "/account/profile", "/account/addresses", "/account/security"],
    );
    assert.deepEqual(
      workspaceLinks
        .filter(({ props }) => props["aria-current"] === "page")
        .map(({ props }) => props.href),
      path === "/account/wishlist" ? [] : [path],
    );
  }
  const standalone = IdentityShell({ children: null });
  assert.equal(standalone.props["data-route-focus"], "preserve");
  assert.equal(elements(standalone, "aside")[0].props["aria-label"], "Shopthie accounts");
});

test("ready staff overview shows the own role and honest tools notice, shares task links with the sidebar", async () => {
  for (const role of ["owner", "admin"] as const) {
    const { overview, chrome } = pages(readyStaff(role));
    const page = overviewPage(overview);
    const content = await body(page);
    const text = JSON.stringify(content);
    assert.equal(elements(content, "dd")[0].props.children, role);
    assert.match(text, /Customer application-access controls/);
    assert.match(text, /customer-supplied, unverified phone.*explicit audited request/);
    assert.match(text, /Private addresses, email and target MFA tools remain unavailable/);
    assert.match(text, /Owner-only Admin access management is separately gated/);
    assert.doesNotMatch(text, /fixture-self-staff|customer directory|revenue|total orders/i);
    const overviewTasks = await render<Promise<Tree>>(
      elements(content, chrome.AdminOverviewTasks)[0],
    );
    const sidebar = (await navigation(page))!;
    const sidebarNav = (sidebar.props.children as Tree[])[0];
    const links = elements(render<Tree>(sidebarNav), "a");
    assert.equal(links[0].props["aria-current"], "page");
    assert.deepEqual(
      links.slice(1).map(({ props }) => props.href),
      elements(overviewTasks, "a").map(({ props }) => props.href),
    );
    assert.deepEqual(
      links.slice(1).map(({ props }) => props.href),
      [
        "/admin/customers",
        "/admin/audit",
        ...(role === "owner" ? ["/admin/staff", "/admin/products"] : []),
      ],
    );
    assert.ok(links.every(({ props }) => props.prefetch === false));
  }
});

test("Admin restricted and ready states share one real logout action and the same utility returns", async () => {
  for (const state of [
    readyStaff("owner"),
    { status: "denied", message: "Denied" },
    { status: "unavailable", message: "Unavailable" },
  ]) {
    const { overview } = pages(state);
    const page = overviewPage(overview);
    const content = await body(page);
    const sidebar = await navigation(page);
    assert.equal(elements(content, "form").length, 0);
    assert.deepEqual(
      elements(sidebar, "a").map(({ props }) => props.href),
      ["/account", "/account/security", "/shop"],
    );
    assert.ok(elements(sidebar, "a").every(({ props }) => props.prefetch === false));
    const forms = elements(sidebar, "form");
    assert.equal(forms.length, 1);
    assert.equal(forms[0].props.action, logout);
    assert.equal(elements(forms[0], "button")[0].props.children, "Sign out");
    if (state.status !== "ready") {
      assert.equal(elements(content, "dd").length, 0);
      const nav = (sidebar!.props.children as Tree[])[0];
      assert.deepEqual(
        elements(render<Tree>(nav), "a").map(({ props }) => props.href),
        ["/admin"],
      );
    }
  }
});

test("staff entry stays noindex; guest and MFA redirects resolve only in the request boundary", async () => {
  const guest = pages({ status: "guest" });
  const page = overviewPage(guest.overview);
  assert.equal(guest.calls(), 0);
  assert.equal(
    (guest.overview.metadata as { robots: { index: boolean; follow: boolean } }).robots.index,
    false,
  );
  assert.equal(
    (guest.overview.metadata as { robots: { index: boolean; follow: boolean } }).robots.follow,
    false,
  );
  assert.equal((page.props.children as Tree).type, Symbol.for("react.suspense"));
  await assert.rejects(body(page), /redirect:\/login/);
  await assert.rejects(body(overviewPage(guest.overview)), /redirect:\/login/);
  assert.equal(guest.calls(), 2);
  assert.equal(await navigation(page), null);
  await assert.rejects(
    body(overviewPage(pages({ status: "mfa_required" }).overview)),
    /redirect:\/account\/security/,
  );
});

test("account navigation links staff entry only for active staff with verified AAL2", async () => {
  for (const [role, aal, hasVerifiedMfa, expected, draftGranted] of [
    ["owner", "aal2", true, true, false],
    ["admin", "aal2", true, true, false],
    ["admin", "aal2", true, true, true],
    ["customer", "aal2", true, false, false],
    ["customer", "aal2", true, false, true],
    ["owner", "aal1", true, false, false],
    ["owner", "aal2", false, false, false],
  ]) {
    const account = load("src/app/(account)/account/page.tsx", {
      ...commonMocks,
      "@/modules/product-catalog/drafts": { draftsPath: "/admin/products/drafts" },
      "@/modules/product-catalog/drafts.server": {
        getProductDraftAccess: async () => ({ status: draftGranted ? "ready" : "denied" }),
      },
      "@/modules/identity/components/identity-shell": { IdentityShell: "shell" },
      "@/modules/identity/server": {
        getIdentity: async () => ({
          status: "active",
          email: "fixture@example.invalid",
          actor: { role, aal, hasVerifiedMfa },
        }),
      },
    });
    const links = elements(await body(overviewPage(account)), "a");
    assert.equal(
      links.some(({ props }) => props.href === "/admin" && props.prefetch === false),
      expected,
    );
    assert.equal(
      links.some(
        ({ props }) => props.href === "/admin/products/drafts" && props.prefetch === false,
      ),
      draftGranted,
    );
  }
});
