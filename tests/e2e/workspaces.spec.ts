import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { devices, expect, test, type Page } from "@playwright/test";

test.skip(process.env.SHOPTHIE_WORKSPACE_BROWSER_TEST !== "1", "loopback workspace fixture only");
test.use({ screenshot: "off", trace: "off", video: "off" });

const provider = "http://127.0.0.1:3132";
const fixtureMode = process.env.SHOPTHIE_WORKSPACE_CATALOG_MODE === "fixture";
const adminRoutes = [
  ["/admin", "Operations dashboard", "Overview"],
  ["/admin/customers", "Customer lookup.", "Customers"],
  ["/admin/audit", "Operational audit history.", "Audit history"],
  ["/admin/staff", "Staff management.", "Staff management"],
  ["/admin/products", "Products", "Products"],
  ["/admin/products/drafts", "Product drafts", "Products"],
  ["/admin/products/featured-collections", "Featured collections", "Products"],
  ["/admin/products/history", "Catalog change history", "Products"],
  ["/admin/products/bulk", "Catalog CSV", "Products"],
  ["/admin/shifts", "Shift calendar", "Shift calendar"],
] as const;
const accountRoutes = [
  ["/account", "Your account.", "Overview"],
  ["/account/profile", "Your profile.", "Profile"],
  ["/account/addresses", "Your addresses.", "Saved addresses"],
  ["/account/security", "Account security.", "Security"],
] as const;

const tasks = (page: Page) => page.getByRole("navigation", { name: "Admin tasks" });
const sections = (page: Page) => page.getByRole("navigation", { name: "Account sections" });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 1, exact: true });
const denied = (page: Page) => page.getByRole("main").getByRole("alert");

async function signIn(page: Page, baseURL: string, role: string) {
  const session = await page.request.get(`${provider}/test/session/${role}`);
  const value = await session.text();
  expect(session.ok() && value.startsWith("base64-")).toBe(true);
  await page.context().addCookies([{ name: "shopthie-auth", value, url: baseURL, httpOnly: true }]);
}

async function openPrivate(page: Page, path: string) {
  const response = await page.goto(path);
  expect(response?.headers()["cache-control"]).toContain("no-store");
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test.beforeEach(async ({ page, request }) => {
  expect((await request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
  await page.addInitScript(() => sessionStorage.setItem("shopthie-intro-v1", "seen"));
});

test("guest Profile navigation never mounts a private workspace", async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector("[data-workspace-path]"))
        document.documentElement.dataset.privateWorkspaceSeen = "true";
    }).observe(document, { childList: true, subtree: true });
  });
  const direct = await page.request.get("/account/profile", { maxRedirects: 0 });
  expect(direct.status()).toBe(307);
  expect(new URL(direct.headers().location, direct.url()).searchParams.get("next")).toBe(
    "/account/profile",
  );
  await page.goto("/shop");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByRole("link", { name: "Account" })
    .click();
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await expect(page.locator("html")).not.toHaveAttribute("data-private-workspace-seen");
});

test("active staff are routed away from every storefront view", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "admin");
  for (const path of [
    "/",
    "/shop?sort=price",
    "/about",
    "/collections/headphones",
    "/products/fixture-product",
    "/compare",
    "/cart",
    "/checkout",
    "/wishlist",
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.locator(".site-header, .site-footer, #shopthie-boot-style")).toHaveCount(0);
  }
});

test("customer settings do not load the store shell", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "customer");
  await page.goto("/account/profile");
  await expect(heading(page, "Your profile.")).toBeVisible();
  await expect(page.locator(".site-header, .site-footer, #shopthie-boot-style")).toHaveCount(0);
});

test("the store boots and its controls work after returning from settings", async ({
  page,
  baseURL,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await signIn(page, baseURL!, "customer");
  await page.goto("/shop");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByRole("link", { name: "Account" })
    .click();
  await expect(heading(page, "Your account.")).toBeVisible();
  await expect(page.locator("#experience, #shopthie-boot-style")).toHaveCount(0);
  const store = page.getByRole("link", { name: "Store", exact: true });
  await expect(store).toHaveCSS("min-height", "44px");
  await store.press("Enter");
  await expect(page).toHaveURL(/\/shop$/);
  await expect(heading(page, "The considered edit.")).toBeVisible();
  await expect(page.locator("[data-workspace-path]")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  await expect(page.locator("#experience:not([inert])")).toBeVisible();
  await expect(page.locator("#shopthie-boot-style")).toHaveCount(1);
  await page.getByRole("button", { name: "Headphones", exact: true }).click();
  await expect(page).toHaveURL(/\/shop\?category=headphones$/);
  await expect(page.getByRole("button", { name: "Headphones", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Open bag", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("capture authorized workspace screenshots", async ({ browser, baseURL }) => {
  const directory = process.env.SHOPTHIE_WORKSPACE_SCREENSHOTS;
  test.skip(!directory, "set the local screenshot directory explicitly");
  await mkdir(directory!, { recursive: true });
  for (const [size, device] of [
    ["desktop", devices["Desktop Chrome"]],
    ["mobile", devices["iPhone 13"]],
  ] as const) {
    for (const [name, role, routes] of [
      [
        "settings",
        "customer",
        [
          ["overview", "/account", "Your account."],
          ["profile", "/account/profile", "Your profile."],
        ],
      ],
      [
        "admin",
        "owner",
        [
          ["overview", "/admin", "Operations dashboard"],
          ["customers", "/admin/customers", "Customer lookup."],
          ["products", "/admin/products", "Products"],
          ["staff", "/admin/staff", "Staff management."],
        ],
      ],
    ] as const) {
      const context = await browser.newContext({ ...device, baseURL, reducedMotion: "reduce" });
      try {
        const page = await context.newPage();
        await signIn(page, baseURL!, role);
        for (const [screen, route, title] of routes) {
          await page.goto(route);
          await expect(heading(page, title)).toBeVisible();
          await expect((name === "settings" ? sections : tasks)(page)).toBeVisible();
          await noOverflow(page);
          await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
          await page.screenshot({
            path: `${directory}/${name}-${screen}-${size}.png`,
            fullPage: true,
            caret: "initial",
          });
        }
      } finally {
        await context.close();
      }
    }
  }
});

test("an Admin never gets Owner task links, including on nested Products deep links", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!, "admin");
  for (const [path, title] of adminRoutes) {
    await openPrivate(page, path);
    await expect(heading(page, title)).toBeVisible();
    await expect(tasks(page).getByRole("link", { name: "Overview", exact: true })).toBeVisible();
    await expect(
      page.locator('main a[href="/admin/staff"], main a[href="/admin/products"]'),
    ).toHaveCount(0);
    if (path === "/admin/staff" || path === "/admin/shifts" || path.startsWith("/admin/products"))
      await expect(denied(page)).toBeVisible();
  }
});

test("first-Owner setup stays out of the Account workspace", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "customer");
  await openPrivate(page, "/account/owner-setup");
  await expect(heading(page, "Owner setup.")).toBeVisible();
  await expect(sections(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Back to account" })).toBeVisible();
});

test("Owner can move from pricing to adjacent catalog tasks and validate a CSV without applying it", async ({
  page,
  baseURL,
}) => {
  test.skip(fixtureMode, "managed catalog only");
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await signIn(page, baseURL!, "owner");
  await openPrivate(page, "/admin");
  const catalog = page
    .getByRole("navigation", { name: "Available staff tools" })
    .getByRole("link", { name: "Products" });
  await expect(catalog).toContainText(/price/i, { timeout: 5000 });
  await catalog.press("Enter");
  const tools = page.getByRole("navigation", { name: "Catalog tools", exact: true });
  await tools.getByRole("link", { name: "Product drafts" }).press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(tools.getByRole("link", { name: "Product drafts" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await tools.getByRole("link", { name: "Catalog CSV" }).press("Enter");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export catalog CSV" }).click();
  const csv = page.getByLabel("Import CSV for preview");
  await csv.setInputFiles(await (await download).path());
  const table = page.getByRole("table", { name: "CSV preview" });
  await expect(table.getByRole("row", { name: /AirPods Max/ })).toContainText("$449.00");
  await expect(page.getByText(/No changes were applied/)).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  await noOverflow(page);
  expect(
    (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => v.id),
  ).toEqual([]);
  await csv.setInputFiles({
    name: "empty.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("invalid"),
  });
  await expect(denied(page)).toHaveText("CSV preview rejected.");
  await expect(table).toHaveCount(0);
});

test("a draft-only Customer can prepare content but cannot read or save live prices", async ({
  page,
  baseURL,
}) => {
  test.skip(fixtureMode, "managed catalog only");
  await signIn(page, baseURL!, "manager");
  await openPrivate(page, "/admin/products/drafts");
  await page.getByLabel("Product URL slug").fill("private-speaker");
  await page.getByLabel("Name", { exact: true }).fill("Private speaker");
  await expect(page.getByLabel("Display price (USD)")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Catalog tools" })).toHaveCount(0);
  await page.getByRole("button", { name: "Save and preview draft" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Private speaker" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish product" })).toHaveCount(0);
  await openPrivate(page, "/admin/products");
  await expect(denied(page)).toHaveText("Catalog editing is not available to this account.");
  await expect(page.getByLabel("Display price (USD)")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Price review" })).toHaveCount(0);
  // The server action must also recheck an editor opened before a session change.
  await signIn(page, baseURL!, "owner");
  await page.reload();
  await page.getByLabel("Display price (USD)").fill("1.23");
  await signIn(page, baseURL!, "manager");
  await page.getByRole("button", { name: "Save product", exact: true }).click();
  await expect(page.getByText("Catalog editing is not available to this account.")).toBeVisible();
  await signIn(page, baseURL!, "owner");
  await page.reload();
  await expect(page.getByLabel("Display price (USD)")).toHaveValue("449.00");
});

async function readyLookup(page: Page, path: string) {
  await page.bringToFront();
  await openPrivate(page, path);
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  if (path === "/admin/customers") {
    // Wait for a fresh self-check before editing: Strict Mode replays the initial lease.
    await Promise.all([
      page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === path &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.evaluate(() => window.dispatchEvent(new Event("focus"))),
    ]);
  }
  await expect(page.getByLabel("Exact username")).toBeEditable();
}

for (const path of ["/admin/customers", "/admin/staff"]) {
  test(`exact lookup does not silently shorten usernames at ${path} (seed 958)`, async ({
    page,
    baseURL,
  }) => {
    await signIn(page, baseURL!, "owner");
    await readyLookup(page, path);
    const field = page.getByLabel("Exact username");
    await expect(field).toBeEditable();
    await page.getByLabel("Lookup reason").selectOption({ index: 1 });
    let seed = 958;
    for (let i = 0; i < 6; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const input = "a".repeat(33 + (seed % 32));
      await field.focus();
      await expect(field).toBeFocused();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.insertText(input);
      await expect(field).toHaveValue(input, { timeout: 2000 });
      await field.press("Enter");
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute("aria-invalid", "true");
      expect(await field.evaluate((input) => (input as HTMLInputElement).validity.valid)).toBe(
        false,
      );
    }
  });
}

test("Owner reviews both directions of a role change with a fresh lookup for each", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await signIn(page, baseURL!, "owner");
  await readyLookup(page, "/admin/staff");
  for (const action of ["Assign", "Remove"]) {
    await page.getByLabel("Exact username").fill("Role_Test");
    await page.getByLabel("Lookup reason").selectOption("staff_assignment");
    await page.getByRole("button", { name: "Look up staff target" }).press("Enter");
    const change = page.getByRole("button", { name: `${action} Admin access` });
    await expect(change).toBeDisabled();
    await expect(page.getByRole("heading", { name: "Review role change" })).toBeVisible({
      timeout: 3000,
    });
    await noOverflow(page);
    const confirm = page.getByRole("checkbox", { name: /Role_Test/ });
    await confirm.press("Space");
    await expect(change).toBeEnabled();
    await page.keyboard.press("Tab");
    await expect(change).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Role change confirmed/)).toBeVisible();
    await expect(confirm).toHaveCount(0);
  }
});

test("customer access review identifies the target and the audit trail records the result", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await signIn(page, baseURL!, "admin");
  await readyLookup(page, "/admin/customers");
  await page.getByLabel("Exact username").fill("Status_Test");
  await page.getByLabel("Lookup reason").selectOption("account_access");
  await page.getByRole("button", { name: "Look up customer" }).click();
  await page.getByLabel("Profile support reason").selectOption("profile_help");
  await page.getByRole("button", { name: "View profile support" }).click();
  await expect(page.getByText("Not provided", { exact: true })).toBeVisible();
  await page.getByLabel("Access change reason").selectOption("customer_request");
  for (const action of ["Suspend", "Reactivate"]) {
    await page.getByRole("button", { name: "Check current access" }).click();
    const change = page.getByRole("button", { name: `${action} application access` });
    await expect(change).toBeDisabled();
    const confirm = page.getByRole("checkbox");
    await expect(confirm).toHaveAccessibleDescription(/Status_Test/, { timeout: 3000 });
    await noOverflow(page);
    await confirm.press("Space");
    await change.press("Enter");
    await expect(page.getByText(/Application access updated/)).toBeVisible();
    await expect(confirm).toHaveCount(0);
  }
  await tasks(page).getByRole("link", { name: "Audit history" }).press("Enter");
  await page.getByRole("button", { name: "Load recent events" }).click();
  const event = page
    .getByRole("list", { name: "Current audit page" })
    .getByRole("listitem")
    .first();
  await expect(event).toContainText("Application access change");
  await expect(event).toContainText("Active");
  await event.getByText("Record identifiers").press("Enter");
  await expect(event.getByText("Actor ID")).toBeVisible();
  await noOverflow(page);
  expect(
    (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => v.id),
  ).toEqual([]);
});

test("the Admin utility landmark provides one sign-out and keeps return destinations", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!, "owner");
  for (const [path, title] of adminRoutes) {
    await openPrivate(page, path);
    await expect(heading(page, title)).toBeVisible();
    const utilities = page.getByRole("navigation", { name: "Admin utilities" });
    await expect(utilities.getByRole("link", { name: "Account", exact: true })).toHaveAttribute(
      "href",
      "/account",
    );
    await expect(utilities.getByRole("link", { name: "Account security" })).toHaveAttribute(
      "href",
      "/account/security",
    );

    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(1);
    await expect(utilities.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
  }
});

test("initial Account and ordinary sign-in do not programmatically focus the main landmark", async ({
  page,
  baseURL,
}) => {
  await page.goto("/login");
  await expect(heading(page, "Welcome back.")).toBeVisible();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await expect(page.getByRole("main")).not.toBeFocused();
  await signIn(page, baseURL!, "customer");
  await openPrivate(page, "/account");
  await expect(heading(page, "Your account.")).toBeVisible();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await expect(page.getByRole("main")).not.toBeFocused();
});

test("an Owner cannot use Products when catalog editing is not ready", async ({
  page,
  request,
  baseURL,
}) => {
  await signIn(page, baseURL!, "owner");
  if (!fixtureMode) expect((await request.post(`${provider}/test/editor/off`)).ok()).toBe(true);
  await openPrivate(page, "/admin");
  await expect(tasks(page).getByRole("link", { name: "Overview" })).toBeVisible();
  await expect(page.locator('main a[href="/admin/products"]')).toHaveCount(0);
  await openPrivate(page, "/admin/products");
  await expect(denied(page)).toHaveText("Catalog editing is temporarily unavailable.");
  await expect(page.locator('main a[href="/admin/products"]')).toHaveCount(0);
  for (const [path] of adminRoutes.filter(([path]) => path.startsWith("/admin/products/"))) {
    await openPrivate(page, path);
    await expect(tasks(page).getByRole("link", { name: "Overview" })).toBeVisible();
    await expect(page.locator('main a[href="/admin/products"]')).toHaveCount(0);
    if (fixtureMode) await expect(denied(page)).toBeVisible();
  }
});

test("guest deep links redirect without Account or Admin controls", async ({ page }) => {
  for (const path of [
    ...adminRoutes.map(([path]) => path),
    ...accountRoutes.map(([path]) => path),
    "/account/owner-setup",
  ]) {
    await openPrivate(page, path);
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
    await expect(heading(page, "Welcome back.")).toBeVisible();
    await expect(tasks(page)).toHaveCount(0);
    await expect(sections(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(0);
  }
});

test("a signed-in Customer is denied on every Admin deep link", async ({ page, baseURL }) => {
  await signIn(page, baseURL!, "customer");
  for (const [path, title] of adminRoutes) {
    await openPrivate(page, path);
    await expect(heading(page, title)).toBeVisible();
    await expect(denied(page)).toBeVisible();
    await expect(tasks(page).getByRole("link")).toHaveText(["Overview"]);
    await expect(page.locator('main a[href^="/admin/"]')).toHaveCount(0);
    await expect(page.getByLabel("Exact username")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Load recent events" })).toHaveCount(0);
  }
});

test("AAL1 redirects from gated Admin routes; Staff management keeps its own MFA message", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!, "owner-aal1");
  for (const [path] of adminRoutes.filter(([path]) => path !== "/admin/staff")) {
    await openPrivate(page, path);
    await expect(page).toHaveURL(/\/account\/security$/);
    await expect(heading(page, "Account security.")).toBeVisible();
    await expect(sections(page).getByRole("link", { name: "Security" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(tasks(page)).toHaveCount(0);
  }
  await openPrivate(page, "/admin/staff");
  await expect(denied(page)).toContainText(/within 5 minutes/);
  await expect(tasks(page).getByRole("link")).toHaveText(["Overview"]);
});

test("unavailable lookup and audit readiness hide only their corresponding task links", async ({
  page,
  request,
  baseURL,
}) => {
  await signIn(page, baseURL!, "owner-stale");
  expect((await request.post(`${provider}/test/staff-tools/off`)).ok()).toBe(true);
  for (const [path] of adminRoutes.slice(0, 4)) {
    await openPrivate(page, path);
    await expect(tasks(page).getByRole("link")).toHaveText(
      fixtureMode ? ["Overview"] : ["Overview", "Products"],
    );
    if (path !== "/admin") await expect(denied(page)).toBeVisible();
  }
});

test("an eligible Owner sees every current task and guarded catalog return at 320 and 390px", async ({
  page,
  baseURL,
}) => {
  test.skip(fixtureMode, "managed catalog only");
  await signIn(page, baseURL!, "owner");
  for (const [path, title, label] of adminRoutes) {
    await page.setViewportSize({ width: 320, height: 820 });
    await openPrivate(page, path);
    await expect(heading(page, title)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Shopthie Admin", exact: true })).toBeVisible();
    await expect(tasks(page).getByRole("link")).toHaveText([
      "Overview",
      "Customers",
      "Audit history",
      "Staff management",
      "Products",
      "Shift calendar",
    ]);
    const nested = path.startsWith("/admin/products/");
    await expect(tasks(page).getByRole("link", { name: label, exact: true })).toHaveAttribute(
      "aria-current",
      nested ? "location" : "page",
    );
    if (nested)
      await expect(page.getByRole("link", { name: "Back to products" })).toHaveAttribute(
        "href",
        "/admin/products",
      );
    if (path === "/admin/staff")
      await expect(page.getByRole("button", { name: "Look up staff target" })).toBeEnabled();
    await expect(denied(page)).toHaveCount(0);
    await noOverflow(page);
    await page.setViewportSize({ width: 390, height: 820 });
    await noOverflow(page);
  }
  await openPrivate(page, "/admin");
  const products = tasks(page).getByRole("link", { name: "Products", exact: true });
  await products.focus();
  await page.keyboard.press("Enter");
  await expect(heading(page, "Products")).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();
  await page.goBack();
  await expect(tasks(page).getByRole("link", { name: "Overview" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goForward();
  await expect(products).toHaveAttribute("aria-current", "page");
});

test("Admin exact lookup, own audit and logout survive navigation without stale private content", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!, "admin");
  await readyLookup(page, "/admin/customers");
  const username = page.getByLabel("Exact username");
  await expect(username).toBeEditable();
  await page.getByLabel("Lookup reason").selectOption("account_access");
  await username.fill("Fixture_Custome");
  await page.getByRole("button", { name: "Look up customer" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: /no (matching|customer)/i }),
  ).toBeVisible();
  await username.fill("Fixture_Customer");
  await page.getByRole("button", { name: "Look up customer" }).click();
  await expect(
    page.getByLabel("Customer lookup result").getByText("Fixture_Customer", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("main")).not.toBeFocused();
  await tasks(page).getByRole("link", { name: "Audit history" }).press("Enter");
  await expect(page.getByText(/Admin scope: only your own/)).toBeVisible();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page.getByRole("list", { name: "Current audit page" })).toHaveCount(0);
  await page.getByRole("button", { name: "Load recent events" }).click();
  await expect(page.getByRole("list", { name: "Current audit page" })).toBeVisible();
  const signout = page.getByRole("button", { name: "Sign out", exact: true });
  await signout.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.context().cookies()).some(({ name }) => name === "shopthie-auth")).toBe(false);
  await page.goBack();
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fcustomers$/);
  await expect(heading(page, "Welcome back.")).toBeVisible();
  await expect(page.getByText("Fixture_Customer", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Current audit page" })).toHaveCount(0);
  await expect(tasks(page)).toHaveCount(0);
  await signIn(page, baseURL!, "customer");
  await openPrivate(page, "/admin/audit");
  await expect(denied(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Load recent events" })).toHaveCount(0);
});

test("profile save does not refocus the page and address and Security controls remain reachable", async ({
  page,
  baseURL,
}) => {
  await signIn(page, baseURL!, "customer");
  await openPrivate(page, "/account/profile");
  const username = page.getByLabel("Username", { exact: true });
  await expect(username).toHaveValue("Fixture_Customer");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("main")).not.toBeFocused();
  await openPrivate(page, "/account/addresses");
  await page.getByRole("button", { name: "Add address" }).click();
  const form = page.getByRole("form", { name: "Add address" });
  await form.getByLabel("Label (optional)").fill("Fixture address");
  await form.getByLabel("Recipient").fill("Fixture Recipient");
  await form.getByLabel("Address line 1").fill("1 Fixture Way");
  await form.getByLabel(/Country/).selectOption("US");
  await form.locator('select[name="subdivision_code"]').selectOption({ label: "California" });
  await form.getByLabel(/Locality/).fill("Fixture City");
  await form.getByLabel(/Postal code/).fill("90001");
  await form.getByRole("button", { name: "Save address" }).click();
  await expect(page.getByRole("heading", { name: "Fixture address" })).toBeVisible();
  await openPrivate(page, "/account/addresses");
  const saved = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Fixture address" }) });
  await expect(saved.getByText("1 Fixture Way", { exact: true })).toBeVisible();
  await saved.getByRole("button", { name: /Delete address/ }).click();
  await saved.getByRole("button", { name: "Confirm delete" }).click();
  await expect(saved).toHaveCount(0);
  await openPrivate(page, "/account/security");
  await expect(page.getByRole("button", { name: "Set up authenticator" })).toBeEnabled();
});

test("a slow keyboard route does not focus outgoing content or steal focus from the resolved form", async ({
  page,
  baseURL,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await signIn(page, baseURL!, "customer");
  await openPrivate(page, "/account");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname === "/account/profile",
    async (route) => {
      started.resolve();
      await release.promise;
      await route.continue();
    },
  );
  await page.evaluate(() => {
    document.addEventListener("focusin", (event) => {
      const main = document.querySelector("main");
      if (event.target === main && main?.dataset.workspacePath !== "/account/profile")
        document.documentElement.dataset.focusedOutgoingWorkspace = "true";
    });
    // Simulate a destination control receiving focus as the streamed form mounts, before
    // the route entrance completes (as a native autofocus field or a user may do).
    const observer = new MutationObserver(() => {
      const field = document.querySelector<HTMLInputElement>(
        'main[data-workspace-path="/account/profile"] input[name="username"]',
      );
      if (field) {
        observer.disconnect();
        field.focus();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  const link = sections(page).getByRole("link", { name: "Profile" });
  await link.focus();
  await page.keyboard.press("Enter");
  try {
    await started.promise;
    await expect(page.getByRole("main")).not.toBeFocused();
    await expect(page.locator("html")).not.toHaveAttribute("data-focused-outgoing-workspace");
  } finally {
    release.resolve();
  }
  await expect(heading(page, "Your profile.")).toBeVisible();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await expect(page.getByLabel("Username", { exact: true })).toBeFocused();
  await expect(page.locator("html")).not.toHaveAttribute("data-focused-outgoing-workspace");
});

for (const [width, reducedMotion] of [
  [320, "reduce"],
  [390, "no-preference"],
] as const) {
  test(`Account keyboard sections, route focus, Back/Forward and geometry at ${width}px`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.emulateMedia({ reducedMotion });
    await signIn(page, baseURL!, "customer");
    await openPrivate(page, "/account");
    await expect(heading(page, "Your account.")).toBeVisible();
    for (const [path, title, label] of accountRoutes) {
      const link = sections(page).getByRole("link", { name: label, exact: true });
      if (path !== "/account") {
        await link.focus();
        await expect(link).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await expect(page.getByRole("main")).toBeFocused();
      }
      await expect(heading(page, title)).toBeVisible();
      await expect(link).toHaveAttribute("aria-current", "page");
      await noOverflow(page);
    }
    await page.goBack();
    await expect(sections(page).getByRole("link", { name: "Saved addresses" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.goForward();
    await expect(sections(page).getByRole("link", { name: "Security" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
}
