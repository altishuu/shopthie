import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.skip(process.env.SHOPTHIE_INVENTORY_BROWSER_TEST !== "1", "Opt-in inventory fixture only");
test.use({ trace: "off", video: "off", screenshot: "off" });
const provider = "http://127.0.0.1:3132";
const inventory = "/admin/products/inventory";
const id = "google-pixel-8";
const option = id + "-128gb";
const selection = `${id}:${option}`;
const shopPath = `/products/${id}`;
const picker = (p: Page) => p.getByRole("combobox", { name: "Product and option" });
const input = (p: Page) => p.getByLabel("Counted balance");
const reason = (p: Page) => p.getByLabel("Adjustment reason");
const save = (p: Page) => p.getByRole("button", { name: "Save count" });
const stored = (p: Page) =>
  p.evaluate(() => JSON.parse(localStorage.getItem("shopthie-commerce-v1")!).cart);
async function signIn(p: Page, role: string) {
  const value = await (await p.request.get(`${provider}/test/session/${role}`)).text();
  expect(value.startsWith("base64-")).toBe(true);
  await p
    .context()
    .addCookies([{ name: "shopthie-auth", value, httpOnly: true, url: "http://127.0.0.1:3131" }]);
}
async function count(p: Page, n: number) {
  await p.bringToFront();
  await input(p).fill(String(n));
  await reason(p).selectOption("correction");
  await save(p).press("Enter");
  await expect(p.getByRole("status").filter({ hasText: "Inventory saved." })).toBeVisible();
  await expect(
    p.getByRole("list", { name: "Recent adjustments" }).getByRole("listitem").first(),
  ).toContainText(`${n} units`);
}
test.beforeEach(async ({ request }) => {
  expect((await request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
});

test("Owner keyboard counts: latest history, stale tab and exact option isolation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, "owner");
  await page.goto("/admin/products");
  await page
    .getByRole("navigation", { name: "Catalog tools" })
    .getByRole("link", { name: "Inventory", exact: true })
    .press("Enter");
  await expect(page).toHaveURL(inventory);
  await expect(picker(page)).toBeVisible();
  await picker(page).selectOption(selection);
  await expect(input(page)).toHaveValue("0");
  await input(page).fill("1.7");
  await page.keyboard.press("Tab");
  await expect(reason(page)).toBeFocused();
  await reason(page).selectOption("received");
  await page.keyboard.press("Tab");
  await expect(save(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: /whole number/i })).toBeVisible();
  await expect(save(page)).toBeFocused();
  const stale = await page.context().newPage();
  await stale.goto(inventory);
  await picker(stale).selectOption(selection);
  await input(stale).fill("17");
  await reason(stale).selectOption("received");
  await count(page, 712345);
  await expect(save(page)).toBeFocused();
  await picker(page).selectOption(`${id}:${id}-256gb`);
  await expect(input(page)).toHaveValue("0");
  await expect(reason(page)).toHaveValue("");
  await expect(page.getByText("Inventory saved.")).toHaveCount(0);
  await stale.bringToFront();
  await expect(input(stale)).toHaveValue("17");
  await save(stale).press("Enter");
  await expect(stale.getByText(/revision has changed/i)).toBeVisible();
  await expect(save(stale)).toBeDisabled();
  await stale.close();
  await page.bringToFront();
  await page.reload();
  await picker(page).selectOption(selection);
  await expect(input(page)).toHaveValue("712345");
  expect(
    (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => v.id),
  ).toEqual([]);
  const res = await page.request.get(inventory);
  expect(res.headers()["cache-control"]).toContain("no-store");
  await page.request.post(`${provider}/test/editor/off`);
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Inventory", exact: true }).getByRole("alert"),
  ).toContainText(/unavailable/i);
  await expect(input(page)).toHaveCount(0);
});

test("guest sees only current capped options, saved intent survives clipping and outage and can be removed at zero", async ({
  page,
  browser,
}) => {
  await signIn(page, "owner");
  await page.goto(inventory);
  await picker(page).selectOption(selection);
  const guest = await browser.newPage({
    viewport: { width: 320, height: 720 },
    reducedMotion: "reduce",
  });
  try {
    await guest.goto(shopPath);
    await expect(guest.getByRole("button", { name: "Out of stock" })).toBeDisabled();
    await count(page, 712345);
    await guest.bringToFront();
    const response = await guest.reload();
    expect(await response!.text()).not.toContain("712345");
    await expect(guest.getByRole("main")).not.toContainText(
      /price and stock|stock (?:are )?simulated/i,
    );
    await guest.getByLabel("Product option").selectOption(id + "-256gb");
    await expect(guest.getByRole("button", { name: "Out of stock" })).toBeDisabled();
    await guest.getByLabel("Product option").selectOption(option);
    const qty = guest.getByRole("spinbutton", { name: "Quantity", exact: true });
    await expect(qty).toHaveAttribute("max", "5");
    await qty.fill("5");
    await guest.getByRole("button", { name: "Add to bag" }).click();
    const drawer = guest.getByRole("dialog");
    await expect(drawer.locator("[data-cart-line]")).toBeVisible();
    const intent = [{ productId: id, variantId: option, quantity: 5 }];
    expect(await stored(guest)).toEqual(intent);
    await count(page, 2);
    await guest.bringToFront();
    await guest.evaluate(() => (document.body.dataset.inventoryVisit = "same"));
    await drawer.getByRole("link", { name: "View your bag" }).click();
    await expect(guest.getByRole("main").getByRole("spinbutton")).toHaveValue("2");
    await expect(guest.locator("body")).toHaveAttribute("data-inventory-visit", "same");
    await expect(guest.locator("[data-cart-subtotal]")).toHaveAttribute(
      "data-cart-subtotal",
      "109800",
    );
    expect(await stored(guest)).toEqual(intent);
    await guest.getByRole("link", { name: "Continue to demo checkout" }).click();
    await expect(guest.getByText(/Qty 2/)).toBeVisible();
    await guest.getByRole("button", { name: "Complete demo" }).click();
    await expect(guest.getByRole("heading", { name: "Demo complete." })).toBeVisible();
    await page.bringToFront();
    await page.reload();
    await picker(page).selectOption(selection);
    await expect(input(page)).toHaveValue("2");
    await count(page, 0);
    await guest.bringToFront();
    await guest.goto("/checkout");
    await expect(guest.getByText("Nothing to preview yet.")).toBeVisible();
    await expect(guest.getByRole("button", { name: "Complete demo" })).toHaveCount(0);
    await guest.request.post(`${provider}/test/public/off`);
    await guest.goto("/cart");
    await expect(guest.getByText(/catalog is temporarily unavailable/i).first()).toBeVisible();
    expect(await stored(guest)).toEqual(intent);
    await guest.request.post(`${provider}/test/public/on`);
    await guest.reload();
    await expect(guest.getByText(/out of stock/i).first()).toBeVisible();
    await expect(guest.getByRole("link", { name: "Continue to demo checkout" })).toHaveCount(0);
    expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await guest.getByRole("button", { name: /Remove Pixel 8.*from bag/i }).press("Enter");
    await expect(guest.getByText("A little room for something good.")).toBeVisible();
    expect(await stored(guest)).toEqual([]);
    await count(page, 5);
    await guest.reload();
    await expect(guest.getByText("A little room for something good.")).toBeVisible();
  } finally {
    await guest.close();
  }
});

test("publishing creates a zero Standard option, not demo quantity; wishlist, restock and drawer removal preserve intent", async ({
  page,
  browser,
}) => {
  await signIn(page, "owner");
  await page.goto("/admin/products/drafts");
  await page.getByLabel("Product URL slug").fill("stock-speaker");
  await page.getByLabel("Name", { exact: true }).fill("Stock Speaker");
  await page.getByLabel("Brand").fill("Studio");
  await page.getByLabel("Category").selectOption("speakers");
  await page.getByLabel("Description").fill("Saved local option");
  await page.getByLabel("Display price (USD)").fill("11.00");
  await page.getByLabel("Demo quantity limit").fill("1");
  await page.getByRole("button", { name: "Save and preview draft" }).press("Enter");
  await page.getByRole("button", { name: "Publish product" }).press("Enter");
  await expect(page).toHaveURL("/admin/products");
  await page.goto(inventory);
  await picker(page).selectOption("stock-speaker:standard");
  await expect(input(page)).toHaveValue("0");
  const guest = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    reducedMotion: "no-preference",
  });
  try {
    await guest.goto("/products/stock-speaker");
    await expect(guest.getByRole("button", { name: "Out of stock" })).toBeDisabled();
    await count(page, 4);
    await guest.bringToFront();
    await guest.reload();
    await guest.getByRole("spinbutton", { name: "Quantity", exact: true }).fill("4");
    await guest.getByRole("button", { name: "Add to bag" }).click();
    const drawer = guest.getByRole("dialog", { name: "Your bag" });
    await expect(drawer.getByRole("spinbutton")).toHaveValue("4");
    await count(page, 0);
    await guest.bringToFront();
    await guest.reload();
    await guest.getByRole("button", { name: /save stock speaker/i }).click();
    await expect
      .poll(() => stored(guest))
      .toEqual([{ productId: "stock-speaker", variantId: "standard", quantity: 4 }]);
    await guest.goto("/wishlist");
    await expect(guest.getByRole("main")).toContainText("Stock Speaker");
    await count(page, 4);
    await guest.bringToFront();
    await guest.goto("/cart");
    await expect(guest.getByRole("spinbutton")).toHaveValue("4");
    await count(page, 0);
    await guest.bringToFront();
    await guest.goto("/shop");
    await guest.getByRole("button", { name: /open.*bag/i }).click();
    await expect(drawer.getByText(/out of stock/i)).toBeVisible();
    await drawer.getByRole("button", { name: /Remove Stock Speaker/ }).press("Enter");
    await expect(drawer.getByRole("heading", { name: "Your bag" })).toBeFocused();
    expect(await stored(guest)).toEqual([]);
  } finally {
    await guest.close();
  }
});

test("Admin without inventory, draft delegate, shopper and expired Owner proof cannot read balances", async ({
  page,
}) => {
  await page.goto(inventory);
  await expect(page).toHaveURL(/\/login\?next=/);
  for (const role of ["admin", "manager", "customer", "owner-stale"]) {
    await signIn(page, role);
    await page.goto(inventory);
    await expect(
      page.getByRole("region", { name: "Inventory", exact: true }).getByRole("alert"),
    ).toContainText("not available");
    await expect(input(page)).toHaveCount(0);
  }
  await signIn(page, "owner-aal1");
  await page.goto(inventory);
  await expect(page).toHaveURL(/\/account\/security/);
});
