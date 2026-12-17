import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.skip(
  process.env.SHOPTHIE_WORKSPACE_BROWSER_TEST !== "1" ||
    process.env.SHOPTHIE_WORKSPACE_CATALOG_MODE === "fixture",
  "Managed loopback workspace only",
);
test.use({ screenshot: "off", trace: "off", video: "off" });
const provider = "http://127.0.0.1:3132";
async function signIn(page: Page, role: string) {
  const value = await (await page.request.get(`${provider}/test/session/${role}`)).text();
  expect(value.startsWith("base64-")).toBe(true);
  await page
    .context()
    .addCookies([{ name: "shopthie-auth", value, httpOnly: true, url: "http://127.0.0.1:3131" }]);
}
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
async function assign(page: Page, scope: string, grant: boolean) {
  await page.bringToFront();
  await page.goto("/admin/staff");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await page.getByRole("link", { name: "Work assignments" }).click();
  await expect(page.locator('main[data-workspace-path="/admin/staff/work"]')).toHaveAttribute(
    "data-motion-ready",
    "true",
  );
  await page
    .getByLabel("Exact username")
    .fill(scope === "Staff workspace" ? "Fixture_Employee" : "Fixture_Target");
  await page.getByLabel("Lookup reason").selectOption("staff_assignment");
  await page.getByRole("button", { name: "Review assignments" }).press("Enter");
  await expect(
    page.getByRole("region", { name: "Work assignments" }).getByRole("status"),
  ).toHaveText("Assignment target checked and audited.");
  const label = `${grant ? "Grant" : "Revoke"} ${scope}`;
  const submit = page.getByRole("button", { name: label, exact: true });
  await expect(submit).toBeVisible();
  await fits(page);
  await page.getByLabel(`Confirm: ${label}`).check();
  await submit.press("Enter");
  await expect(page.getByText("Assignment updated and audited.", { exact: true })).toBeVisible();
}
test.beforeEach(async ({ request }) => {
  expect((await request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
});
test("Staff workspace: employee keeps shopping, not Admin, same-session revoke", async ({
  browser,
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const guest = await page.request.get("/staff", { maxRedirects: 0 });
  expect(guest.status()).toBe(307);
  expect(new URL(guest.headers().location, guest.url()).searchParams.get("next")).toBe("/staff");
  await signIn(page, "employee");
  await page.goto("/staff");
  await expect(page.getByText("not available", { exact: false }).first()).toBeVisible();
  const wishlist = process.env.SHOPTHIE_WISHLIST_BROWSER_TEST === "1";
  const saved = page
    .getByRole("list", { name: "Saved to your account" })
    .getByText("AirPods Max", { exact: true });
  if (wishlist) {
    await page.goto("/account/wishlist");
    await page.getByLabel("Product to save").selectOption("apple-airpods-max");
    await page.getByRole("button", { name: "Save to account" }).click();
    await expect(saved).toBeVisible();
  }
  const owner = await browser.newPage({
    viewport: { width: 320, height: 700 },
    reducedMotion: "reduce",
  });
  try {
    await signIn(owner, "owner");
    await assign(owner, "Staff workspace", true);
    await page.bringToFront();
    await page.goto("/account");
    const link = page.getByRole("link", { name: "Staff workspace" });
    await link.press("Enter");
    await expect(page.getByRole("heading", { name: "Your assignment" })).toBeVisible();
    await expect(page.getByRole("main")).toBeFocused();
    await fits(page);
    expect(
      (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => v.id),
    ).toEqual([]);
    await expect(page.getByRole("navigation", { name: "Admin tasks" })).toHaveCount(0);
    await page.goto("/shop");
    await expect(page).toHaveURL(/\/shop$/);
    if (wishlist) {
      await page.goto("/account/wishlist");
      await expect(saved).toBeVisible();
    }
    await page.goto("/admin/products");
    await expect(page.getByText("not available", { exact: false }).first()).toBeVisible();
    await page.goto("/admin/products/drafts");
    await expect(page.getByText("not available", { exact: false }).first()).toBeVisible();
    await signIn(page, "employee-aal1");
    await page.goto("/staff");
    await expect(page).toHaveURL(/\/account\/security\?next=\/staff$/);
    await expect(page.getByRole("link", { name: "Return to Staff workspace" })).toHaveCount(0);
    await signIn(page, "employee");
    await page.reload();
    await expect(page.getByRole("link", { name: "Return to Staff workspace" })).toHaveAttribute(
      "href",
      "/staff",
    );
    for (const role of ["employee-phone", "manager", "admin", "customer"]) {
      await signIn(page, role);
      await page.goto("/staff");
      await expect(page.getByText("not available", { exact: false }).first()).toBeVisible();
    }
    await signIn(page, "employee");
    const response = await page.goto("/staff");
    expect(response?.headers()["cache-control"]).toContain("no-store");
    await expect(page.getByRole("heading", { name: "Your assignment" })).toBeVisible();
    await assign(owner, "Staff workspace", false);
    await page.bringToFront();
    await page.reload();
    await expect(page.getByText("not available", { exact: false }).first()).toBeVisible();
    await page.goto("/account");
    await expect(page.getByRole("heading", { name: "Your account." })).toBeVisible();
    await expect(link).toHaveCount(0);
    if (wishlist) {
      await page.goto("/account/wishlist");
      await expect(saved).toBeVisible();
    }
  } finally {
    await owner.close();
  }
});

test("Shift calendar: scheduling permission, keyboard assignment, staff punches and audited correction", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const owner = await browser.newPage();
  const adminContext = await browser.newContext({
    viewport: { width: 1366, height: 850 },
    reducedMotion: "no-preference",
  });
  const admin = await adminContext.newPage();
  const time = (n: number) => new Date(Date.now() + 60000 * n).toISOString().slice(0, 16);
  try {
    await signIn(owner, "owner");
    await signIn(admin, "admin");
    await signIn(page, "employee");
    await admin.goto("/admin/shifts");
    await expect(admin.getByText(/Shift calendar is not available/)).toBeVisible();
    await assign(owner, "Staff workspace", true);
    await assign(owner, "Scheduling", true);
    await admin.bringToFront();
    await admin.goto("/admin");
    await expect(admin.getByRole("link", { name: "Products", exact: true })).toHaveCount(0);
    await admin
      .getByRole("navigation", { name: "Admin tasks" })
      .getByRole("link", { name: "Shift calendar" })
      .press("Enter");
    const worker = admin.getByLabel("Staff member");
    await worker.selectOption({ label: "Fixture_Employee" });
    await admin.getByLabel("Shift start").fill(time(-60));
    await admin.getByLabel("Shift end").fill(time(60));
    await admin.getByRole("button", { name: "Schedule shift" }).press("Enter");
    const card = admin.getByRole("article");
    await expect(card).toHaveCount(1);
    await card.getByText("Edit or cancel shift").press("Enter");
    const draftEndAfterTask = time(90);
    await card.getByLabel("Revised end").fill(draftEndAfterTask);
    await card.getByLabel("Task title").fill("Receive deliveries");
    await admin.keyboard.press("Tab");
    await expect(card.getByRole("button", { name: "Assign task" })).toBeFocused();
    await admin.keyboard.press("Enter");
    await expect(card.getByText("Receive deliveries", { exact: true })).toBeVisible();
    await expect(card.getByLabel("Revised end")).toHaveValue(draftEndAfterTask);
    const draftTaskAfterTimes = "Unsaved second task";
    await card.getByLabel("Task title").fill(draftTaskAfterTimes);
    const draftEndAfterTimes = time(120);
    await card.getByLabel("Revised end").fill(draftEndAfterTimes);
    await card.getByRole("button", { name: "Save times" }).press("Enter");
    await expect(card.getByLabel("Task title")).toHaveValue(draftTaskAfterTimes);
    await expect(card.getByLabel("Revised end")).toHaveValue(draftEndAfterTimes);
    await fits(admin);
    expect(
      (await new AxeBuilder({ page: admin }).include(".shift-calendar").analyze()).violations.map(
        (v) => v.id,
      ),
    ).toEqual([]);
    await page.bringToFront();
    await page.goto("/staff");
    await expect(page.getByLabel("Staff member")).toHaveCount(0);
    const punch = page.getByRole("button", { name: "Clock in", exact: true });
    await punch.press("Enter");
    await page.getByRole("button", { name: "Complete Receive deliveries" }).press("Enter");
    await expect(page.getByText(/Completed at/)).toBeVisible();
    await fits(page);
    expect(
      (await new AxeBuilder({ page }).include(".shift-calendar").analyze()).violations.map(
        (v) => v.id,
      ),
    ).toEqual([]);
    await page.getByRole("button", { name: "Clock out", exact: true }).press("Enter");
    await expect(page.getByText("Clocked out", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Clocked out", { exact: true })).toBeVisible();
    await admin.bringToFront();
    await card.getByLabel("Task title").fill("Stale task");
    await card.getByRole("button", { name: "Assign task" }).press("Enter");
    await expect(admin.getByText(/shift or assignment changed/)).toBeVisible();
    await admin.reload();
    await expect(card).not.toContainText("Stale task");
    await expect(card.getByText(/Completed at/)).toBeVisible();
    await card.getByText("Correct attendance", { exact: true }).press("Enter");
    await card.getByLabel("Actual start").fill(time(-50));
    await card.getByLabel("Actual end").fill(time(-1));
    await card.getByLabel("Reason").selectOption("wrong_time");
    await card.getByLabel("Confirm correction").check();
    await page.bringToFront();
    await page.goto("/account/profile");
    await page.getByLabel("Username", { exact: true }).fill("Fixture_Employee_Renamed");
    await page.getByRole("button", { name: "Save profile" }).press("Enter");
    await expect(page.getByRole("status").filter({ hasText: /saved/i })).toBeVisible();
    await admin.bringToFront();
    await admin.getByRole("button", { name: "Save correction" }).press("Enter");
    await expect(admin.getByText(/shift or assignment changed/)).toBeVisible();
    await admin.getByRole("button", { name: "Refresh week" }).press("Enter");
    await expect(card).toContainText("Fixture_Employee_Renamed");
    await expect(card.getByLabel("Confirm correction")).not.toBeChecked();
    await card.getByLabel("Confirm correction").check();
    await card.getByRole("button", { name: "Save correction" }).press("Enter");
    await expect(admin.getByText("Attendance corrected and audited.")).toBeVisible();
    await page.bringToFront();
    await page.goto("/account/profile");
    await page.getByLabel("Username", { exact: true }).fill("Fixture_Employee");
    await page.getByRole("button", { name: "Save profile" }).press("Enter");
    await expect(page.getByRole("status").filter({ hasText: /saved/i })).toBeVisible();
    await assign(owner, "Scheduling", false);
    await admin.bringToFront();
    await admin.reload();
    await expect(admin.getByText(/Shift calendar is not available/)).toBeVisible();
    await page.bringToFront();
    await page.goto("/admin/shifts");
    await expect(page.getByText(/Shift calendar is not available/)).toBeVisible();
  } finally {
    await adminContext.close();
    await owner.close();
  }
});
test("Shift calendar: Owner overnight edit, UTC readback, overlap and cancellation at 320px", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await signIn(page, "owner");
  await assign(page, "Staff workspace", true);
  await page.goto("/admin/shifts");
  const choose = async (zone: string) => {
    await page.getByLabel("Week starting").fill("2032-05-06");
    await page.getByLabel("Time zone").selectOption(zone);
    await page.getByRole("button", { name: "Show week" }).press("Enter");
    await expect(
      page.getByRole("group", { name: `2032-05-06 – 2032-05-12 · ${zone}` }),
    ).toBeEnabled();
  };
  await page.getByLabel("Time zone").selectOption("Asia/Manila");
  await expect(page.getByRole("button", { name: "Schedule shift" })).toBeDisabled({
    timeout: 2000,
  });
  await choose("Asia/Manila");
  const schedule = async () => {
    await page.getByLabel("Staff member").selectOption({ label: "Fixture_Employee" });
    await page.getByLabel("Shift start").fill("2032-05-06T23:30");
    await page.getByLabel("Shift end").fill("2032-05-07T06:30");
    await page.getByRole("button", { name: "Schedule shift" }).press("Enter");
  };
  await schedule();
  const shift = page.getByRole("article");
  await expect(shift).toContainText("23:30");
  await schedule();
  await expect(page.getByText(/already has a shift/)).toBeVisible();
  await shift.getByText("Edit or cancel shift").press("Enter");
  await shift.getByLabel("Revised end").fill("2032-05-07T08:00");
  await fits(page);
  await shift.getByRole("button", { name: "Save times" }).press("Enter");
  await expect(shift).toContainText("08:00");
  await page.reload();
  await choose("UTC");
  await expect(shift).toContainText("15:30");
  await expect(shift).toContainText("00:00");
  await shift.getByText("Edit or cancel shift").press("Enter");
  await shift.getByLabel("Confirm cancellation").check();
  await shift.getByRole("button", { name: "Cancel shift" }).press("Enter");
  await expect(shift).toContainText("Cancelled");
  await expect(shift.getByLabel("Task title")).toHaveCount(0);
  await fits(page);
  const plain = await browser.newPage({ javaScriptEnabled: false });
  try {
    await signIn(plain, "owner");
    await plain.goto("/admin/shifts");
    // Streamed HTML may be in a hidden Suspense segment with scripting disabled.
    await expect(
      plain.locator(".shift-calendar button").filter({ hasText: "Schedule shift" }),
    ).toBeDisabled({ timeout: 2000 });
  } finally {
    await plain.close();
  }
});
test("Shift calendar: delayed task submission cannot cross scheduling revocation and reissue", async ({
  page,
  browser,
}) => {
  const owner = await browser.newPage();
  const release = Promise.withResolvers<void>();
  try {
    await signIn(owner, "owner");
    await signIn(page, "admin");
    await assign(owner, "Staff workspace", true);
    await assign(owner, "Scheduling", true);
    await page.bringToFront();
    await page.goto("/admin/shifts");
    await page.getByLabel("Staff member").selectOption({ label: "Fixture_Employee" });
    const time = (n: number) => new Date(Date.now() + 60000 * n).toISOString().slice(0, 16);
    await page.getByLabel("Shift start").fill(time(90));
    await page.getByLabel("Shift end").fill(time(180));
    await page.getByRole("button", { name: "Schedule shift" }).press("Enter");
    await page.getByLabel("Task title").fill("Old permission");
    let held = false;
    await page.route("**/admin/shifts", async (route) => {
      if (
        route.request().method() === "POST" &&
        route.request().postData()?.includes("Old permission")
      ) {
        held = true;
        await release.promise;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Assign task" }).press("Enter");
    await expect.poll(() => held).toBe(true);
    await assign(owner, "Scheduling", false);
    await assign(owner, "Scheduling", true);
    release.resolve();
    await owner.goto("/admin/shifts");
    await expect(owner.getByRole("article")).toHaveCount(1);
    await page.bringToFront();
    await expect(page.getByText(/Access changed|Shift calendar is not available/)).toBeVisible();
    await page.reload();
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.getByText("Old permission")).toHaveCount(0);
  } finally {
    release.resolve();
    await owner.close();
  }
});
const scopes = ["Product copy", "Pricing", "Publishing", "Inventory"] as const;
test.describe("Desktop assignment lifecycle", () => {
  test.use({
    isMobile: false,
    hasTouch: false,
    viewport: { width: 1366, height: 820 },
    reducedMotion: "no-preference",
  });
  test("a submitted price cannot cross revocation and reissue, even in the same session", async ({
    page,
    browser,
  }) => {
    const owner = await browser.newPage();
    const release = Promise.withResolvers<void>();
    try {
      await signIn(owner, "owner");
      await signIn(page, "admin");
      await assign(owner, "Pricing", true);
      await page.bringToFront();
      await page.goto("/admin/products");
      const panel = page.getByRole("region", { name: "Pricing" });
      await panel.getByRole("combobox").selectOption("google-pixel-8");
      const price = panel.getByLabel("Display price (USD)");
      await expect(price).toHaveValue("549.00");
      await fits(page);
      expect(
        (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => v.id),
      ).toEqual([]);
      await price.fill("333.21");
      let held = false;
      await page.route("**/admin/products", async (route) => {
        if (route.request().method() === "POST" && route.request().postData()?.includes("333.21")) {
          held = true;
          await release.promise;
        }
        await route.continue();
      });
      await price.press("Tab");
      await expect(panel.getByRole("button", { name: "Save price" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect.poll(() => held).toBe(true);
      await assign(owner, "Pricing", false);
      await assign(owner, "Pricing", true);
      release.resolve();
      await expect(page.locator('section[aria-label="Pricing"] [role="status"]')).toContainText(
        "Access changed",
      );
      await page.bringToFront();
      await page.goto("/admin/products");
      await panel.getByRole("combobox").selectOption("google-pixel-8");
      await expect(price).toHaveValue("549.00");
    } finally {
      release.resolve();
      await owner.close();
    }
  });
});
test("two grants remain independent across saves and partial revocation (seed 5017)", async ({
  page,
  browser,
}) => {
  const owner = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await signIn(owner, "owner");
    await signIn(page, "admin");
    await assign(owner, "Product copy", true);
    await assign(owner, "Pricing", true);
    await page.bringToFront();
    await page.goto("/admin/products");
    const copy = page.getByRole("region", { name: "Product copy" });
    const pricing = page.getByRole("region", { name: "Pricing" });
    for (const panel of [copy, pricing])
      await panel.getByRole("combobox").selectOption("google-pixel-8");
    const name = copy.getByLabel("Name", { exact: true });
    const price = pricing.getByLabel("Display price (USD)");
    let seed = 5017;
    const next = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0);
    let savedName = "",
      savedPrice = "";
    for (let i = 0; i < 3; i++) {
      savedName = `Pending copy ${next()}`;
      savedPrice = ((next() % 9999) / 100).toFixed(2);
      await name.fill(savedName);
      await price.fill(savedPrice);
      await pricing.getByRole("button", { name: "Save price" }).press("Enter");
      await expect(pricing).toContainText(`Saved: $${savedPrice}`);
      await expect(name).toHaveValue(savedName);
      await price.fill("23.54");
      await copy.getByRole("button", { name: "Save copy" }).press("Enter");
      await expect(pricing.getByRole("combobox").locator("option:checked")).toContainText(
        savedName,
      );
      await expect(price).toHaveValue("23.54");
    }
    await assign(owner, "Product copy", false);
    await page.bringToFront();
    await page.goto("/admin/products");
    await pricing.getByRole("combobox").selectOption("google-pixel-8");
    await expect(copy).toHaveCount(0);
    await expect(pricing.getByRole("combobox").locator("option:checked")).toContainText(savedName);
    await expect(price).toHaveValue(savedPrice);
  } finally {
    await owner.close();
  }
});
test("Live inventory: assigned Admin counts, reissue rejects a pending adjustment and Back renews access", async ({
  page,
  browser,
}) => {
  test.skip(
    process.env.SHOPTHIE_INVENTORY_BROWSER_TEST !== "1",
    "Requires opt-in inventory fixture",
  );
  const owner = await browser.newPage({ reducedMotion: "reduce" });
  const release = Promise.withResolvers<void>();
  const path = "/admin/products/inventory";
  const quantity = page.getByLabel("Counted balance");
  const choose = () =>
    page.getByLabel("Product and option").selectOption("google-pixel-8:google-pixel-8-256gb");
  try {
    await page.setViewportSize({ width: 320, height: 700 });
    await signIn(owner, "owner");
    await signIn(page, "admin");
    await assign(owner, "Inventory", true);
    await page.bringToFront();
    await page.goto("/admin/products");
    await page
      .getByRole("region", { name: "Inventory", exact: true })
      .getByRole("link", { name: "Manage inventory" })
      .press("Enter");
    await expect(page).toHaveURL(path);
    await choose();
    await expect(quantity).toHaveValue("0");
    await quantity.fill("57");
    await page.getByLabel("Adjustment reason").selectOption("received");
    await page.getByRole("button", { name: "Save count" }).press("Enter");
    await expect(page.getByText("Inventory saved.")).toBeVisible();
    await expect(page.getByRole("list", { name: "Recent adjustments" })).toContainText("57 units");
    await fits(page);
    await quantity.fill("762345");
    await page.getByLabel("Adjustment reason").selectOption("correction");
    let held = false;
    await page.route("**/admin/products/inventory", async (route) => {
      if (route.request().method() === "POST" && route.request().postData()?.includes("762345")) {
        held = true;
        await release.promise;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Save count" }).press("Enter");
    await expect.poll(() => held).toBe(true);
    await assign(owner, "Inventory", false);
    await assign(owner, "Inventory", true);
    release.resolve();
    await expect(
      page.locator('main [role="alert"]').filter({ hasText: "Access changed" }),
    ).toHaveCount(1);
    await page.bringToFront();
    await page.goto(path);
    await choose();
    await expect(quantity).toHaveValue("57");
    await page
      .getByRole("navigation", { name: "Admin tasks" })
      .getByRole("link", { name: "Overview" })
      .press("Enter");
    await expect(page).toHaveURL(/\/admin$/);
    await assign(owner, "Inventory", false);
    await page.bringToFront();
    await page.goBack();
    await expect(page).toHaveURL(path);
    await expect(
      page.getByRole("region", { name: "Inventory", exact: true }).getByRole("alert"),
    ).toContainText("not available");
    await expect(quantity).toHaveCount(0);
    await expect(page.getByText(/57 units/)).toHaveCount(0);
  } finally {
    release.resolve();
    await owner.close();
  }
});
test("A revoked assignment cannot be restored by browser Back", async ({ page, browser }) => {
  const owner = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await signIn(owner, "owner");
    await signIn(page, "admin");
    await assign(owner, "Pricing", true);
    await page.bringToFront();
    await page.goto("/admin/products");
    await expect(page.getByLabel("Display price (USD)")).toBeVisible();
    await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
    await page.getByRole("link", { name: "Overview", exact: true }).press("Enter");
    await expect(page).toHaveURL(/\/admin$/);
    await assign(owner, "Pricing", false);
    await page.bringToFront();
    await page.goBack();
    await expect(page).toHaveURL(/\/admin\/products$/);
    await expect(page.getByText("Catalog editing is not available to this account.")).toBeVisible();
    await expect(page.getByLabel("Display price (USD)")).toHaveCount(0);
  } finally {
    await owner.close();
  }
});
for (const [slug, seed] of [
  ["aaa-speaker", 6101],
  ["zzz-speaker", 6102],
] as const) {
  test(`publishing ${slug} keeps independent editor targets and drafts (seed ${seed})`, async ({
    page,
    browser,
  }) => {
    const owner = await browser.newPage({ reducedMotion: "reduce" });
    const guest = await browser.newPage({ reducedMotion: "reduce" });
    const copyName = `Unsaved copy ${seed}`;
    const copyDescription = `Unsaved description ${seed}`;
    const price = ((seed % 9000) / 100 + 20).toFixed(2);
    const publishedName = `Published speaker ${seed}`;
    try {
      await signIn(owner, "owner");
      await signIn(page, "admin");
      await owner.goto("/admin/products/drafts");
      await owner.getByLabel("Product URL slug").fill(slug);
      await owner.getByLabel("Name", { exact: true }).fill(publishedName);
      await owner.getByLabel("Brand").fill("Fixture Audio");
      await owner.getByLabel("Category").selectOption("speakers");
      await owner.getByLabel("Description").fill(`Published description ${seed}`);
      await owner.getByLabel("Display price (USD)").fill("12.34");
      await owner.getByLabel("Demo quantity limit").fill("2");
      await owner.getByRole("button", { name: "Save and preview draft" }).click();
      await expect(owner.getByRole("button", { name: "Publish product" })).toBeEnabled();

      await assign(owner, "Product copy", true);
      await assign(owner, "Pricing", true);
      await assign(owner, "Publishing", true);
      await page.bringToFront();
      await page.goto("/admin/products");
      await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
      const copy = page.getByRole("region", { name: "Product copy", exact: true });
      const pricing = page.getByRole("region", { name: "Pricing", exact: true });
      const publishing = page.getByRole("region", { name: "Publishing", exact: true });
      await expect(copy.getByRole("combobox")).toHaveValue("apple-airpods-max");
      await expect(pricing.getByRole("combobox")).toHaveValue("apple-airpods-max");
      await copy.getByLabel("Name", { exact: true }).fill(copyName);
      await expect(copy.getByLabel("Name", { exact: true })).toHaveValue(copyName);
      await copy.getByLabel("Description").fill(copyDescription);
      await expect(copy.getByLabel("Description")).toHaveValue(copyDescription);
      await pricing.getByLabel("Display price (USD)").fill(price);
      await publishing.getByRole("combobox").selectOption(slug);
      await publishing.getByRole("checkbox").check();
      await publishing.getByRole("button", { name: "Publish saved draft" }).press("Enter");
      await expect(publishing.getByRole("status")).toContainText("Saved and audited");

      await expect(copy.getByRole("combobox")).toHaveValue("apple-airpods-max");
      await expect(pricing.getByRole("combobox")).toHaveValue("apple-airpods-max");
      await expect(copy.getByLabel("Name", { exact: true })).toHaveValue(copyName);
      await expect(copy.getByLabel("Description")).toHaveValue(copyDescription);
      await expect(pricing.getByLabel("Display price (USD)")).toHaveValue(price);

      await copy.getByRole("button", { name: "Save copy" }).press("Enter");
      await expect(copy.getByRole("status")).toContainText("Saved and audited");
      await expect(pricing.getByRole("combobox")).toHaveValue("apple-airpods-max");
      await expect(pricing.getByRole("combobox").locator("option:checked")).toContainText(
        `${copyName} · apple-airpods-max`,
      );
      await expect(pricing.getByLabel("Display price (USD)")).toHaveValue(price);

      await pricing.getByRole("button", { name: "Save price" }).press("Enter");
      await expect(pricing.getByRole("status")).toContainText("Saved and audited");
      await guest.goto("/products/apple-airpods-max");
      await expect(guest.getByRole("main")).toContainText(copyName);
      await expect(guest.getByRole("main")).toContainText(`$${price}`);
      await guest.goto(`/products/${slug}`);
      await expect(guest.getByRole("main")).toContainText(publishedName);
    } finally {
      await owner.close();
      await guest.close();
    }
  });
}

test("publishing consent is cleared when the saved draft revision changes (seed 6113)", async ({
  page,
  browser,
}) => {
  const owner = await browser.newPage({ reducedMotion: "reduce" });
  const editor = await browser.newPage({ reducedMotion: "reduce" });
  const guest = await browser.newPage({ reducedMotion: "reduce" });
  const slug = "consent-revision-speaker";
  try {
    await signIn(owner, "owner");
    await signIn(editor, "owner");
    await signIn(page, "admin");
    await owner.goto("/admin/products/drafts");
    await owner.getByLabel("Product URL slug").fill(slug);
    await owner.getByLabel("Name", { exact: true }).fill("Consent Revision Speaker");
    await owner.getByLabel("Brand").fill("Fixture Audio");
    await owner.getByLabel("Category").selectOption("speakers");
    await owner.getByLabel("Description").fill("A saved draft for consent revision coverage.");
    await owner.getByLabel("Display price (USD)").fill("12.34");
    await owner.getByLabel("Demo quantity limit").fill("2");
    await owner.getByRole("button", { name: "Save and preview draft" }).click();
    await expect(owner.getByRole("button", { name: "Publish product" })).toBeEnabled();

    await assign(owner, "Product copy", true);
    await assign(owner, "Publishing", true);
    await page.bringToFront();
    await page.goto("/admin/products");
    const copy = page.getByRole("region", { name: "Product copy", exact: true });
    const publishing = page.getByRole("region", { name: "Publishing", exact: true });
    await publishing.getByRole("combobox").selectOption(slug);
    await expect(publishing).toContainText("revision 0");
    await publishing.getByRole("checkbox").check();
    await expect(publishing.getByRole("checkbox")).toBeChecked();

    await editor.goto(`/admin/products/drafts?draft=${slug}`);
    await editor.getByLabel("Brand").fill("Fixture Audio Revision 2");
    await editor.getByRole("button", { name: "Save and preview draft" }).click();
    await expect(
      editor.getByRole("region", { name: "Consent Revision Speaker", exact: true }),
    ).toContainText("Fixture Audio Revision 2");

    await page.bringToFront();
    await copy.getByLabel("Name", { exact: true }).fill("Unrelated copy 6113");
    await copy.getByRole("button", { name: "Save copy" }).press("Enter");
    await expect(copy.getByRole("status")).toContainText("Saved and audited");
    await expect(publishing).toContainText("revision 1");
    await expect(publishing.getByRole("checkbox")).not.toBeChecked();
    await publishing.getByRole("button", { name: "Publish saved draft" }).press("Enter");
    await expect(publishing.getByRole("status")).toHaveText("");
    expect((await guest.request.get(`/products/${slug}`)).status()).toBe(404);
  } finally {
    await owner.close();
    await editor.close();
    await guest.close();
  }
});

test("settled sibling refresh preserves untouched copy fields (seed 6317)", async ({
  page,
  browser,
}) => {
  const owner = await browser.newPage({ reducedMotion: "reduce" });
  const other = await browser.newPage({ reducedMotion: "reduce" });
  const guest = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await signIn(owner, "owner");
    await signIn(page, "admin");
    await signIn(other, "admin");
    await assign(owner, "Product copy", true);
    await assign(owner, "Pricing", true);
    await page.goto("/admin/products");
    await other.goto("/admin/products");
    const copy = page.getByRole("region", { name: "Product copy", exact: true });
    const otherCopy = other.getByRole("region", { name: "Product copy", exact: true });
    const pricing = page.getByRole("region", { name: "Pricing", exact: true });
    const localName = "Local title 6317";
    const remoteDescription = "Remote description 6317";
    await copy.getByRole("combobox").selectOption("apple-airpods-max");
    await otherCopy.getByRole("combobox").selectOption("apple-airpods-max");
    await copy.getByLabel("Name", { exact: true }).fill(localName);
    await otherCopy.getByLabel("Description").fill(remoteDescription);
    await otherCopy.getByRole("button", { name: "Save copy" }).press("Enter");
    await expect(otherCopy.getByRole("status")).toContainText("Saved and audited");
    await expect(otherCopy.getByLabel("Description")).toHaveValue(remoteDescription);

    await pricing.getByRole("combobox").selectOption("sonos-play-1");
    await pricing.getByLabel("Display price (USD)").fill("158.89");
    await pricing.getByRole("button", { name: "Save price" }).press("Enter");
    await expect(pricing).toContainText("Saved: $158.89");
    await expect(copy.getByLabel("Name", { exact: true })).toHaveValue(localName);
    await expect(copy.getByLabel("Description")).toHaveValue(remoteDescription);

    await copy.getByRole("button", { name: "Save copy" }).press("Enter");
    await expect(copy.getByRole("status")).toContainText("Saved and audited");
    await guest.goto("/products/apple-airpods-max");
    await expect(guest.getByRole("main")).toContainText(localName);
    await expect(guest.getByRole("main")).toContainText(remoteDescription);
  } finally {
    await owner.close();
    await other.close();
    await guest.close();
  }
});

test("settled sibling refresh conflicts on concurrent copy field (seed 6318)", async ({
  page,
  browser,
}) => {
  const owner = await browser.newPage({ reducedMotion: "reduce" });
  const other = await browser.newPage({ reducedMotion: "reduce" });
  const guest = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await signIn(owner, "owner");
    await signIn(page, "admin");
    await signIn(other, "admin");
    await assign(owner, "Product copy", true);
    await assign(owner, "Pricing", true);
    await page.goto("/admin/products");
    await other.goto("/admin/products");
    const copy = page.getByRole("region", { name: "Product copy", exact: true });
    const otherCopy = other.getByRole("region", { name: "Product copy", exact: true });
    const pricing = page.getByRole("region", { name: "Pricing", exact: true });
    const localName = "Local copy 6318";
    const remoteName = "Remote copy 6318";
    await copy.getByRole("combobox").selectOption("apple-airpods-max");
    await otherCopy.getByRole("combobox").selectOption("apple-airpods-max");
    await copy.getByLabel("Name", { exact: true }).fill(localName);
    await otherCopy.getByLabel("Name", { exact: true }).fill(remoteName);
    await otherCopy.getByRole("button", { name: "Save copy" }).press("Enter");
    await expect(otherCopy.getByRole("status")).toContainText("Saved and audited");

    await pricing.getByRole("combobox").selectOption("sonos-play-1");
    await pricing.getByLabel("Display price (USD)").fill("158.90");
    await pricing.getByRole("button", { name: "Save price" }).press("Enter");
    await expect(pricing).toContainText("Saved: $158.90");
    await expect(copy.getByLabel("Name", { exact: true })).toHaveValue(localName);
    await expect(copy.getByRole("status")).toContainText("This revision has changed");

    await guest.goto("/products/apple-airpods-max");
    await expect(guest.getByRole("main")).toContainText(remoteName);
  } finally {
    await owner.close();
    await other.close();
    await guest.close();
  }
});

test("settled sibling refresh conflicts on concurrent price field (seed 6319)", async ({
  page,
  browser,
}) => {
  const owner = await browser.newPage({ reducedMotion: "reduce" });
  const other = await browser.newPage({ reducedMotion: "reduce" });
  const guest = await browser.newPage({ reducedMotion: "reduce" });
  try {
    await signIn(owner, "owner");
    await signIn(page, "admin");
    await signIn(other, "admin");
    await assign(owner, "Product copy", true);
    await assign(owner, "Pricing", true);
    await page.goto("/admin/products");
    await other.goto("/admin/products");
    const copy = page.getByRole("region", { name: "Product copy", exact: true });
    const otherPricing = other.getByRole("region", { name: "Pricing", exact: true });
    const pricing = page.getByRole("region", { name: "Pricing", exact: true });
    const localPrice = "158.91";
    const remotePrice = "158.92";
    await pricing.getByRole("combobox").selectOption("apple-airpods-max");
    await otherPricing.getByRole("combobox").selectOption("apple-airpods-max");
    await pricing.getByLabel("Display price (USD)").fill(localPrice);
    await otherPricing.getByLabel("Display price (USD)").fill(remotePrice);
    await otherPricing.getByRole("button", { name: "Save price" }).press("Enter");
    await expect(otherPricing).toContainText(`Saved: $${remotePrice}`);

    await copy.getByRole("combobox").selectOption("sonos-play-1");
    await copy.getByLabel("Name", { exact: true }).fill("Unrelated copy 6319");
    await copy.getByRole("button", { name: "Save copy" }).press("Enter");
    await expect(copy.getByRole("status")).toContainText("Saved and audited");
    await expect(pricing.getByLabel("Display price (USD)")).toHaveValue(localPrice);
    await expect(pricing.getByRole("status")).toContainText("This revision has changed");

    await guest.goto("/products/apple-airpods-max");
    await expect(guest.getByRole("main")).toContainText(`$${remotePrice}`);
  } finally {
    await owner.close();
    await other.close();
    await guest.close();
  }
});

for (const scope of scopes)
  test(`Admin: isolated ${scope}, saved result and live revoke`, async ({ page, browser }) => {
    const owner = await browser.newPage({
      viewport: { width: 1280, height: 850 },
      reducedMotion: "reduce",
    });
    const guest = await browser.newPage({ reducedMotion: "reduce" });
    try {
      await signIn(owner, "owner");
      await signIn(page, "admin");
      await page.setViewportSize(
        scope === "Product copy" ? { width: 1280, height: 880 } : { width: 320, height: 740 },
      );
      await page.goto("/admin/staff/work");
      await expect(page.getByRole("alert").filter({ hasText: "not available" })).toBeVisible();
      if (scope === "Publishing") {
        await owner.goto("/admin/products/drafts");
        await owner.getByLabel("Product URL slug").fill("work-speaker");
        await owner.getByLabel("Name", { exact: true }).fill("Work Speaker");
        await owner.getByLabel("Brand").fill("Studio");
        await owner.getByLabel("Category").selectOption("speakers");
        await owner.getByLabel("Description").fill("Saved by the Owner.");
        await owner.getByLabel("Display price (USD)").fill("12.34");
        await owner.getByLabel("Demo quantity limit").fill("2");
        await owner.getByRole("button", { name: "Save and preview draft" }).click();
        await expect(owner.getByRole("heading", { name: "Work Speaker" })).toBeVisible();
      }
      await assign(owner, scope, true);
      await page.bringToFront();
      await page.goto("/admin");
      await page
        .getByRole("navigation", { name: "Admin tasks" })
        .getByRole("link", { name: "Products", exact: true })
        .press("Enter", { timeout: 10000 });
      const panel = page.getByRole("region", { name: scope, exact: true });
      await expect(panel).toBeVisible();
      await fits(page);
      for (const other of scopes.filter((s) => s !== scope))
        await expect(page.getByRole("region", { name: other, exact: true })).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Catalog tools" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Product editor" })).toHaveCount(0);
      if (scope === "Inventory") {
        await expect(panel).toContainText("Inventory permission active");
        await expect(panel.getByRole("link", { name: "Manage inventory" })).toHaveCount(
          process.env.SHOPTHIE_INVENTORY_BROWSER_TEST === "1" ? 1 : 0,
        );
        await expect(panel.locator("button,input,select")).toHaveCount(0);
      } else {
        if (scope === "Publishing") {
          await expect(panel).toContainText("Saved by the Owner.");
          await expect(panel).toContainText("$12.34");
          await expect(panel.getByRole("textbox")).toHaveCount(0);
          await panel.getByRole("checkbox").check();
          await panel.getByRole("button", { name: "Publish saved draft" }).press("Enter");
        } else {
          await panel.getByRole("combobox").selectOption("google-pixel-8");
          if (scope === "Product copy") {
            await expect(panel.getByLabel("Display price (USD)")).toHaveCount(0);
            await panel.getByLabel("Name", { exact: true }).fill("Work Pixel");
            await panel.getByLabel("Description").fill("Changed by a copy editor.");
            await panel.getByRole("button", { name: "Save copy" }).press("Enter");
          } else {
            await expect(panel.getByLabel("Description")).toHaveCount(0);
            const price = panel.getByLabel("Display price (USD)");
            await price.fill("123.459");
            await panel.getByRole("button", { name: "Save price" }).press("Enter");
            await expect(panel.getByRole("status")).toContainText("Check");
            await price.fill("123.45");
            await panel.getByRole("button", { name: "Save price" }).press("Enter");
          }
        }
        await expect(panel.getByRole("status")).toContainText("Saved and audited");
        await guest.goto(
          scope === "Publishing" ? "/products/work-speaker" : "/products/google-pixel-8",
        );
        await expect(guest.getByRole("main")).toContainText(
          scope === "Publishing" ? "Work Speaker" : scope === "Pricing" ? "$123.45" : "Work Pixel",
        );
        await expect(guest.getByRole("main")).toContainText(
          scope === "Publishing" ? "$12.34" : scope === "Pricing" ? "Pixel 8" : "$549.00",
        );
      }
      await assign(owner, scope, false);
      await page.bringToFront();
      await page.goto("/admin/products");
      await expect(
        page.getByText("Catalog editing is not available to this account."),
      ).toBeVisible();
      await expect(panel).toHaveCount(0);
    } finally {
      await owner.close();
      await guest.close();
    }
  });
