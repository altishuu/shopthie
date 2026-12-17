import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import {
  adminTaskLinks,
  delegatedDraftTask,
  readAdminTasks,
} from "../../src/modules/staff/workspace-tasks.ts";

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
  "@/modules/work/server": { getWorkPageState: async () => ({ status: "denied" }) },
  "./sign-out-button": { SignOutButton: "sign-out" },
  "./settings-privacy": {},
  "@/modules/identity/mfa/server": {},
  "@/components/motion/route-motion-ready": { RouteMotionReady: "ready-marker" },
  "@/modules/identity/actions": { logoutAction: logout },
  "@/modules/identity/server": { getIdentity: async () => ({ status: "guest" }) },
  "@/modules/identity/policy": { canEnterStaffWorkspace: () => false },
  "@/modules/wishlist/server": { accountWishlistEnabled: () => false },
  "@/modules/orders/server": { ordersEnabled: () => false },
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
    "@/modules/work/server": commonMocks["@/modules/work/server"],
    "server-only": {},
    "@/modules/staff/server": { getStaffPageState: readWorkspaceStaff },
    "@/modules/customer-lookup/server": { getCustomerLookupPageState: async () => ready },
    "@/modules/audit-view/server": { getAuditViewPageState: async () => ready },
    "@/modules/staff-management/server": { getStaffManagementPageState: async () => ready },
    "@/modules/product-catalog/server": {
      catalogMode: () => "managed",
      readCatalogEditor: async () => [],
    },
    "@/modules/product-catalog/drafts.server": {
      getProductDraftAccess: async () => ({ status: "denied" }),
    },
    "./workspace-tasks": { delegatedDraftTask, readAdminTasks },
  });
  const shell = load("src/modules/identity/components/identity-shell.tsx", {
    ...commonMocks,
    "@/app/identity.css": {},
  });
  const chrome = load("src/modules/staff/admin-workspace.tsx", {
    ...commonMocks,
    "@/modules/product-catalog/server": { liveInventory: () => false },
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
    const nav = render<Tree>(accountNav);
    assert.equal(nav.props["aria-label"], "Account sections");
    const workspaceLinks = elements(nav, "a");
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
  assert.equal(standalone.props["data-workspace-path"], undefined);
  assert.equal(elements(standalone, "aside")[0].props["aria-label"], "Shopthie accounts");
});

test("account navigation only adds saved items after a current customer check", async () => {
  let identity: unknown = { status: "guest" };
  const shellModule = load("src/modules/identity/components/identity-shell.tsx", {
    ...commonMocks,
    "@/modules/identity/server": { getIdentity: async () => identity },
    "@/app/identity.css": {},
    "@/modules/wishlist/server": { accountWishlistEnabled: () => true },
  }) as { IdentityShell: (props: Record<string, unknown>) => Tree };
  const shell = shellModule.IdentityShell({
    workspace: { kind: "account", path: "/account" },
    children: null,
  });
  const sidebar = elements(shell, "aside")[0];
  const nav = render<Tree>((sidebar.props.children as Tree[])[1]);
  const links = elements(nav, "a");
  const saved = elements(nav, Symbol.for("react.suspense"))[0].props.children as Tree;
  for (identity of [
    { status: "guest" },
    { status: "active", actor: { role: "admin" } },
    { status: "mfa_required" },
    { status: "unavailable" },
  ]) {
    assert.equal(await render<Promise<null>>(saved), null);
  }
  identity = { status: "active", actor: { role: "customer" } };
  assert.equal(
    elements(await render<Promise<Tree>>(saved), "a")[0].props.href,
    "/account/wishlist",
  );
  assert.deepEqual(
    links.map(({ props }) => props.href),
    ["/account", "/account/profile", "/account/addresses", "/account/security"],
  );

  const account = load("src/app/(account)/account/page.tsx", {
    ...commonMocks,
    "@/modules/orders/server": { ordersEnabled: () => true },
    "@/modules/product-catalog/drafts": { draftsPath: "/admin/products/drafts" },
    "@/modules/product-catalog/drafts.server": {
      getProductDraftAccess: async () => ({ status: "denied" }),
    },
    "@/modules/wishlist/server": { accountWishlistEnabled: () => true },
    "@/modules/identity/components/identity-shell": { IdentityShell: "shell" },
    "@/modules/identity/server": {
      getIdentity: async () => ({
        status: "active",
        email: "customer@example.invalid",
        actor: { role: "customer", aal: "aal1", hasVerifiedMfa: false },
      }),
    },
  });
  assert.equal(
    elements(await body(overviewPage(account)), "a").some(
      ({ props }) => props.href === "/account/wishlist",
    ),
    true,
  );
  assert.ok(
    elements(await body(overviewPage(account)), "a").some(
      ({ props }) => props.href === "/checkout",
    ),
  );
});

test("ready staff overview shows the own role and honest tools notice, shares task links with the sidebar", async () => {
  for (const role of ["owner", "admin"] as const) {
    const { overview, chrome } = pages(readyStaff(role));
    const page = overviewPage(overview);
    const content = await body(page);
    const text = JSON.stringify(content);
    assert.equal(elements(content, "dd")[0].props.children, role);
    assert.equal(elements(content, "h1")[0].props.children, "Operations dashboard");
    assert.equal(elements(content, "dd")[1].props.children, "Authenticator verified");
    assert.match(text, /Tools appear only when they’re available to your session/);
    assert.doesNotMatch(text, /fixture-self-staff|customer directory|revenue|total orders/i);
    const overviewTasks = await render<Promise<Tree>>(
      elements(content, chrome.AdminOverviewTasks)[0],
    );
    const sidebar = (await navigation(page))!;
    const links = elements(render<Tree>(sidebar), "a");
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
        ...(role === "owner" ? ["/admin/staff", "/admin/products", "/admin/shifts"] : []),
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
    const shell = render<Tree>(page);
    const utilities = render<Tree>((shell.props.workspace as { utilities: Tree }).utilities);
    assert.equal(utilities.props["aria-label"], "Admin utilities");
    assert.equal(elements(content, "form").length, 0);
    assert.deepEqual(
      elements(utilities, "a").map(({ props }) => props.href),
      ["/account", "/account/security"],
    );
    assert.ok(elements(utilities, "a").every(({ props }) => props.prefetch === false));
    const forms = elements(utilities, "form");
    assert.equal(forms.length, 1);
    assert.equal(forms[0].props.action, logout);
    assert.equal(elements(forms[0], "button")[0].props.children, "Sign out");
    if (state.status !== "ready") {
      assert.equal(elements(content, "dd").length, 0);
      const nav = (await navigation(page))!;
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
