import { expect, test, type Page } from "@playwright/test";

test.skip(process.env.SHOPTHIE_INVENTORY_BROWSER_TEST !== "1", "Opt-in live fixture only");
test.use({ trace: "off", video: "off", screenshot: "off" });
const provider = "http://127.0.0.1:3132";
const path = "/admin/procurement";
async function signIn(page: Page, role: string) {
  const value = await (await page.request.get(`${provider}/test/session/${role}`)).text();
  expect(value.startsWith("base64-")).toBe(true);
  await page
    .context()
    .addCookies([{ name: "shopthie-auth", value, httpOnly: true, url: "http://127.0.0.1:3131" }]);
}
test.beforeEach(async ({ page }) => {
  expect((await page.request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
  await signIn(page, "owner");
  await page.goto(path);
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
});
async function add(page: Page, name: string) {
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Add supplier" }) });
  await form.getByLabel("Supplier name").fill(name);
  await form.getByLabel("Private contact").fill("buyer@example.test");
  await form.getByLabel("Private address").fill("Test road");
  await form.getByRole("button").press("Enter");
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}
test("procurement-only Admin can work until revoked; Back conceals retained supplier data", async ({
  browser,
  page,
}) => {
  const assign = async (action: "Grant" | "Revoke") => {
    await page.bringToFront();
    await page.goto("/admin/staff/work");
    await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
    await page.getByLabel("Exact username").fill("Fixture_Target");
    await page.getByLabel("Lookup reason").selectOption("staff_assignment");
    await page.getByRole("button", { name: "Review assignments" }).press("Enter");
    const label = `${action} Suppliers and receiving`;
    await page.getByLabel(`Confirm: ${label}`).check();
    await page.getByRole("button", { name: label, exact: true }).press("Enter");
    await expect(page.getByText("Assignment updated and audited.", { exact: true })).toBeVisible();
  };
  await assign("Grant");
  const admin = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    reducedMotion: "reduce",
  });
  try {
    await signIn(admin, "admin");
    await admin.goto("/admin/products");
    await expect(admin.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
    const link = admin.getByRole("link", { name: "Manage suppliers and receiving" });
    await expect(link).toBeVisible();
    await link.focus();
    await expect(link).toBeFocused();
    await admin.keyboard.press("Enter");
    await expect(admin).toHaveURL(path);
    await add(admin, "Private Supplier");
    await admin.getByRole("link", { name: "Back to products" }).press("Enter");
    await expect(admin).toHaveURL("/admin/products");
    await assign("Revoke");
    await admin.bringToFront();
    await admin.goBack();
    await expect(admin).toHaveURL(path);
    await expect(admin.getByText(/Procurement is unavailable/)).toBeVisible();
    await expect(admin.getByRole("article")).toHaveCount(0);
    await page.bringToFront();
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Private Supplier" })).toBeVisible();
  } finally {
    await admin.close();
  }
});
const pixel = "google-pixel-8:google-pixel-8-256gb";
test("losing private editor access hides retained contact data on focus", async ({ page }) => {
  await add(page, "Private Supplier");
  await page.request.post(`${provider}/test/editor/off`);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(/Procurement is unavailable/)).toBeVisible({ timeout: 5000 });
  await expect(page.getByLabel("Private contact")).toHaveCount(0);
});
const other = "apple-iphone-15:apple-iphone-15-128gb";
const sourcing = (p: Page) => p.getByRole("region", { name: "Product and variant sourcing" });
const picker = (p: Page) => sourcing(p).getByLabel("Product and option");
async function source(page: Page, option: string, sku: string, cost: string, supplier: string) {
  const section = sourcing(page);
  await picker(page).selectOption(option);
  await section
    .getByRole("combobox", { name: "Supplier", exact: true })
    .selectOption({ label: supplier });
  await section.getByLabel("Supplier SKU").fill(sku);
  await section.getByLabel("Unit cost").fill(cost);
  await section.getByLabel("Lead time").fill("7");
  await section.getByLabel("Minimum order").fill("2");
  await section.getByRole("button", { name: "Save sourcing" }).press("Enter");
  await expect(section.getByRole("status")).toHaveText("Saved.");
  await expect(picker(page)).toHaveValue(option);
}
test("edit a non-first source without overwriting another product or sibling option", async ({
  page,
}) => {
  await add(page, "East");
  await add(page, "West");
  await source(page, other, "FIRST", "150", "East");
  await source(page, pixel, "SECOND", "240", "West");
  await page.reload();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await picker(page).selectOption(pixel);
  await expect(sourcing(page).getByLabel("Supplier SKU")).toHaveValue("SECOND");
  await expect(sourcing(page).locator("select[name=supplier_id] option:checked")).toHaveText(
    "West",
  );
  await expect(sourcing(page).getByLabel("Lead time")).toHaveValue("7");
  await expect(sourcing(page).getByLabel("Minimum order")).toHaveValue("2");
  await source(page, pixel, "REVISED", "345", "West");
  await page.reload();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  for (const [option, sku, cost] of [
    [other, "FIRST", "150"],
    [pixel, "REVISED", "345"],
    [pixel.replace("256", "128"), "", "0"],
  ]) {
    await picker(page).selectOption(option);
    await expect(sourcing(page).getByLabel("Supplier SKU")).toHaveValue(sku);
    await expect(sourcing(page).getByLabel("Unit cost")).toHaveValue(cost);
  }
});

for (const draft of ["new", "manually reassigned"] as const) {
  test(`archiving the ${draft} draft's supplier requires explicit replacement`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await add(page, "East");
    await add(page, "West");
    const section = sourcing(page);
    const supplier = section.getByRole("combobox", { name: "Supplier", exact: true });
    const original = draft === "new" ? "East" : "West";
    if (draft === "manually reassigned") {
      await source(page, pixel, "PREVIOUS", "125", "East");
      await supplier.selectOption({ label: original });
    } else await picker(page).selectOption(pixel);
    await expect(supplier.locator("option:checked")).toHaveText(original);
    await section.getByLabel("Supplier SKU").fill("DRAFT-ONLY");
    await section.getByLabel("Unit cost").fill("753");
    await page
      .getByRole("article")
      .filter({ hasText: original })
      .getByRole("button", { name: "Archive supplier" })
      .press("Enter");
    await expect(page.getByRole("heading", { name: `${original} · Archived` })).toBeVisible();
    await expect(supplier).toHaveValue("", { timeout: 3000 });
    await expect(supplier.locator("option:checked")).toHaveText(
      `${original} archived — choose a replacement`,
    );
    await section.getByRole("button").press("Enter");
    await expect(supplier).toBeFocused();
    await expect(section.getByLabel("Supplier SKU")).toHaveValue("DRAFT-ONLY");
    await expect(section.getByLabel("Unit cost")).toHaveValue("753");
    await add(page, "South");
    await expect(supplier).toHaveValue("");
    await supplier.selectOption({ label: "South" });
    await section.getByRole("button").press("Enter");
    const orders = page.getByRole("region", { name: "Purchase orders" });
    await expect(orders.getByLabel(/Order quantity.*DRAFT-ONLY.*753/)).toBeVisible();
    await page.reload();
    await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
    await picker(page).selectOption(pixel);
    await expect(supplier.locator("option:checked")).toHaveText("South");
    await expect(section.getByLabel("Supplier SKU")).toHaveValue("DRAFT-ONLY");
    await expect(section.getByLabel("Unit cost")).toHaveValue("753");
    await expect(orders.locator("option:checked")).toHaveText("South");
  });
}

test("a stale second line rejects the whole order until the new terms are reviewed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await add(page, "East");
  await source(page, other, "ORIGINAL", "500", "East");
  await source(page, pixel, "AFTER", "98765", "East");
  const orders = page.getByRole("region", { name: "Purchase orders" });
  const prepare = async () => {
    await orders.getByLabel("Reference").fill("TWO-TAB");
    await orders.getByLabel(/Order quantity.*ORIGINAL/).fill("3");
    await orders.getByLabel(/Order quantity.*256gb/).fill("4");
  };
  await prepare();
  const second = await page.context().newPage();
  await second.goto(path);
  await expect(second.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await source(second, pixel, "LATEST", "111111", "East");
  await page.bringToFront();
  const submit = orders.getByRole("button", { name: "Create purchase order" });
  await expect(orders.getByLabel(/Order quantity.*AFTER.*98765/)).toHaveValue("4");
  await submit.press("Enter");
  await expect(orders.getByRole("status").first()).toContainText(/reload.*review/i, {
    timeout: 5000,
  });
  await page.reload();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await expect(orders.getByLabel(/Order quantity.*LATEST.*111111/)).toBeVisible();
  await expect(orders.getByRole("article")).toHaveCount(0);
  await prepare();
  await submit.press("Enter");
  const po = orders.getByRole("article").filter({ hasText: "TWO-TAB" });
  await expect(po).toContainText("LATEST · 0/4 units · cost snapshot 111111");
  await expect(po).toContainText("ORIGINAL · 0/3 units · cost snapshot 500");
});

test("a sibling save cannot silently reprice quantities already entered", async ({ page }) => {
  await add(page, "East");
  await source(page, pixel, "REVIEWED", "250", "East");
  const orders = page.getByRole("region", { name: "Purchase orders" });
  await orders.getByLabel("Reference").fill("DRAFT");
  await orders.getByLabel(/Order quantity.*REVIEWED/).fill("4");
  await sourcing(page).getByLabel("Unit cost").fill("500");
  await sourcing(page).getByRole("button").press("Enter");
  await expect(sourcing(page).locator('input[name="revision"]')).toHaveValue("2");
  await expect(orders.getByLabel(/Order quantity.*REVIEWED.*250/)).toHaveValue("4", {
    timeout: 3000,
  });
  await orders.getByRole("button", { name: "Create purchase order" }).press("Enter");
  await expect(orders.getByRole("status").first()).toContainText(/reload.*review/i);
  await expect(orders.getByRole("article")).toHaveCount(0);
  await orders.getByLabel(/Order quantity.*REVIEWED/).clear();
  await expect(orders.getByLabel(/Order quantity.*REVIEWED.*500/)).toHaveValue("");
});

test("320px: two partial receipts remain traceable on an archived supplier, not the storefront", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(
    true,
  );
  await add(page, "Northwind");
  await source(page, pixel, "PRIVATE-SKU", "712345", "Northwind");
  await source(page, other, "SECOND-SKU", "1245", "Northwind");
  const orders = page.getByRole("region", { name: "Purchase orders" });
  await orders.getByLabel("Reference").fill("PO-41");
  await orders.getByLabel(/Order quantity.*256gb/).fill("5");
  await orders.getByLabel(/Order quantity.*128gb/).fill("4");
  await orders.getByRole("button", { name: "Create purchase order" }).press("Enter");
  const po = orders.getByRole("article").filter({ hasText: "PO-41" });
  await expect(po).toContainText("712345");
  const receipts = po.getByRole("list", { name: "Receipt history" }).getByRole("listitem");
  await po.getByLabel("Receipt key").fill("delivery-0");
  await po.getByLabel(/Receive quantity.*256gb/).fill("6");
  await po.getByRole("button", { name: "Receive once" }).press("Enter");
  await expect(po.getByRole("status")).toContainText("Not saved");
  await expect(po.getByLabel("Receipt key")).toHaveValue("delivery-0", { timeout: 3000 });
  await expect(po.getByLabel(/Receive quantity.*256gb/)).toHaveValue("6");
  await expect(receipts).toHaveCount(0);
  for (const [index, qty] of [2, 1].entries()) {
    if (index) await po.getByLabel("Receipt key").fill(`delivery-${index}`);
    await po.getByLabel(/Receive quantity.*256gb/).fill(String(qty));
    if (!index) await po.getByLabel(/Receive quantity.*128gb/).fill("4");
    await po.getByRole("button", { name: "Receive once" }).press("Enter");
    await expect(receipts).toHaveCount(index + 1);
    await expect(po.getByLabel("Receipt key")).toHaveValue("");
    await expect(po.getByLabel(/Receive quantity.*256gb/)).toHaveValue("");
  }
  await expect(receipts.first()).toContainText("apple-iphone-15-128gb · 4 units");
  await po.getByLabel("Receipt key").fill("delivery-0");
  await po.getByLabel(/Receive quantity.*256gb/).fill("2");
  await po.getByRole("button", { name: "Receive once" }).press("Enter");
  await expect(po.getByRole("status")).toContainText("already recorded");
  await page.getByRole("button", { name: "Archive supplier" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Northwind · Archived" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await expect(orders.getByRole("button", { name: "Create purchase order" })).toHaveCount(0);
  await expect(po).toContainText("Northwind");
  await expect(po).toContainText("3/5");
  await expect(receipts).toHaveCount(2);
  for (const [i, n] of [2, 1].entries()) {
    await expect(receipts.nth(i)).toContainText(`google-pixel-8-256gb · ${n} units`);
    await expect(receipts.nth(i).locator("time")).toHaveAttribute("datetime", /^\d{4}-/);
  }
  await expect(receipts.locator("code")).toHaveText(["delivery-0", "delivery-1"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  for (const role of ["admin", "customer", "owner-stale"]) {
    await signIn(page, role);
    const res = await page.request.get(path);
    expect(await res.text()).not.toMatch(/buyer@example.test|PRIVATE-SKU|PO-41|712345/);
  }
  await page.context().clearCookies();
  expect(await (await page.request.get("/products/google-pixel-8")).text()).not.toMatch(
    /buyer@example.test|PRIVATE-SKU|PO-41|712345/,
  );
});

test("keyboard supplier edits persist and a stale tab cannot overwrite them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await add(page, "Northwind");
  const stale = await page.context().newPage();
  await stale.goto(path);
  const edit = (p: Page) => p.getByRole("article").filter({ hasText: "Northwind" });
  await expect(edit(stale).getByLabel("Supplier name")).toHaveValue("Northwind");
  await page.bringToFront();
  await edit(page).getByLabel("Supplier name").fill("Northwind East");
  await edit(page).getByLabel("Private contact").fill("east@example.test");
  await edit(page).getByLabel("Private address").fill("East road");
  await page.keyboard.press("Tab");
  await expect(edit(page).getByRole("button", { name: "Save supplier" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(edit(page).getByRole("heading")).toHaveText("Northwind East");
  await expect(edit(page).getByRole("status").first()).toHaveText("Saved.", { timeout: 3000 });
  await expect(edit(page).getByRole("button", { name: "Save supplier" })).toBeFocused();
  await stale.bringToFront();
  await edit(stale).getByLabel("Supplier name").fill("Northwind stale");
  await edit(stale).getByRole("button", { name: "Save supplier" }).press("Enter");
  await expect(
    edit(stale)
      .getByRole("status")
      .filter({ hasText: /reload/i }),
  ).toBeVisible();
  await stale.reload();
  await expect(edit(stale).getByLabel("Supplier name")).toHaveValue("Northwind East");
  await expect(edit(stale).getByLabel("Private contact")).toHaveValue("east@example.test");
  await expect(edit(stale).getByLabel("Private address")).toHaveValue("East road");
});
