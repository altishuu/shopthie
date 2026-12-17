import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
test.skip(process.env.SHOPTHIE_ORDERS_BROWSER_TEST !== "1", "Local checkout fixture only");
test.use({ trace: "off", video: "off", screenshot: "off" });
const provider = "http://127.0.0.1:3132";
const storage = "shopthie-commerce-v1";
const bag = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).cart, storage);
const button = (page: Page) => page.getByRole("button", { name: "Place order" });
const delivery = (page: Page) => page.getByRole("radio", { name: /Test Buyer.*12 Test Lane/ });
const method = (page: Page) => page.getByRole("checkbox", { name: /pay on delivery/i });
const receipt = (page: Page) => page.getByRole("region", { name: "Order history" });
async function signIn(page: Page, role = "customer") {
  const value = await (await page.request.get(`${provider}/test/session/${role}`)).text();
  expect(value.startsWith("base64-")).toBe(true);
  await page
    .context()
    .addCookies([{ name: "shopthie-auth", value, httpOnly: true, url: "http://127.0.0.1:3131" }]);
}
async function checkout(page: Page) {
  await signIn(page);
  await page.goto("/products/google-pixel-8");
  await expect(page.getByRole("button", { name: "Add to bag" })).toBeEnabled();
  await page.getByRole("button", { name: "Add to bag" }).press("Enter");
  await page.getByRole("dialog").getByRole("link", { name: "Continue to checkout" }).press("Enter");
  await expect(delivery(page)).toBeVisible();
}
test.beforeEach(async ({ request }) => {
  expect((await request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
});
test("keyboard checkout, receipt after reload and cancellation restore stock", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await checkout(page);
  await expect(button(page)).toBeDisabled();
  await delivery(page).press("Space");
  await expect(button(page)).toBeDisabled();
  await method(page).press("Space");
  await page.keyboard.press("Tab");
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toContainText("$549.00");
  expect(
    (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => v.id),
  ).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Order placed\./)).toBeFocused();
  await expect.poll(() => bag(page)).toEqual([]);
  await expect(receipt(page)).toContainText("12 Test Lane");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(
    /Test Lane|Test Buyer|54900|checkoutKey/,
  );
  await page.reload();
  await receipt(page).locator("summary").press("Enter");
  await expect(receipt(page)).toContainText("128 GB");
  await receipt(page).getByRole("button", { name: "Cancel order" }).press("Enter");
  await expect(page.getByRole("button", { name: "Confirm cancellation" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Keep order" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await receipt(page).getByRole("button", { name: "Confirm cancellation" }).press("Enter");
  await expect(page.getByText(/Order cancelled\./)).toBeFocused();
  await page.reload();
  await expect(receipt(page).locator("summary")).toContainText("Cancelled");
  await page.goto("/products/google-pixel-8");
  await expect(page.getByRole("spinbutton", { name: "Quantity", exact: true })).toHaveAttribute(
    "max",
    "2",
  );
});
test("320px reduced motion: a new price requires a new confirmation", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await checkout(page);
  await delivery(page).check();
  await method(page).check();
  expect((await page.request.post(`${provider}/test/order-price`)).ok()).toBe(true);
  await button(page).click();
  await expect(page.getByText(/Price or product details changed/)).toBeFocused();
  await expect(button(page)).toBeDisabled();
  expect(await bag(page)).toHaveLength(1);
  await page.getByRole("button", { name: "Reload and review" }).click();
  await expect(button(page)).toContainText("$601.23");
  await expect(delivery(page)).not.toBeChecked();
  await expect(method(page)).not.toBeChecked();
  await delivery(page).check();
  await method(page).check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await button(page).click();
  await expect(receipt(page).locator("summary")).toContainText("$601.23");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/account");
  await page.getByRole("link", { name: /Your orders/ }).click();
  await expect(receipt(page).locator("summary")).toContainText("$601.23");
});
test("response lost after commit: preserve the bag, recover the only receipt after reload", async ({
  page,
}) => {
  await checkout(page);
  await delivery(page).check();
  await method(page).check();
  await page.route(
    "**/checkout",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
    { times: 1 },
  );
  await button(page).click();
  await expect(page.getByText(/Could not confirm/)).toBeVisible();
  expect(await bag(page)).toHaveLength(1);
  await page.reload();
  await expect(receipt(page).locator("summary")).toHaveCount(1);
  await expect(button(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Remove ordered items from bag" }).click();
  await expect.poll(() => bag(page)).toEqual([]);
  await page.reload();
  await expect(receipt(page).locator("summary")).toHaveCount(1);
});
test("guest, cross-session and unavailable public catalog cannot place orders or clear the bag", async ({
  page,
}) => {
  await page.goto("/checkout");
  await expect(page.getByRole("link", { name: "Sign in to order" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Complete demo" })).toHaveCount(0);
  await checkout(page);
  const response = await page.request.get("/checkout/state");
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(await (await page.request.get("/checkout")).text()).not.toContain("12 Test Lane");
  await delivery(page).check();
  await method(page).check();
  await page.request.post(`${provider}/test/public/off`);
  await button(page).click();
  await expect(page.getByText(/item or service is unavailable/)).toBeVisible();
  expect(await bag(page)).toHaveLength(1);
  await page.request.post(`${provider}/test/public/on`);
  await page.reload();
  await delivery(page).check();
  await method(page).check();
  await signIn(page, "employee");
  await button(page).click();
  await expect(page.getByText(/Orders unavailable/)).toBeVisible();
  await expect(page.getByText(/Test Lane/)).toHaveCount(0);
  expect(await bag(page)).toHaveLength(1);
  await signIn(page);
  await page.reload();
  await expect(page.getByText(/no orders yet/)).toBeVisible();
  expect(
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide"));
      return document.body.textContent?.includes("Test Lane");
    }),
  ).toBe(false);
  await signIn(page, "employee");
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await expect(page.getByRole("link", { name: "Save a delivery address" })).toBeVisible();
  await expect(page.getByText(/Test Lane/)).toHaveCount(0);
});
test("bad receipt totals cannot clear the bag or announce success", async ({ page }) => {
  await checkout(page);
  await delivery(page).check();
  await method(page).check();
  await page.route(
    "**/checkout/state",
    async (route) => {
      const response = await route.fetch();
      const view = await response.json();
      view.snapshot.orders[0].totalMinor++;
      await route.fulfill({ response, json: view });
    },
    { times: 1 },
  );
  await button(page).click();
  await expect(page.getByText(/Could not confirm|Orders unavailable/)).toBeVisible();
  expect(await bag(page)).toHaveLength(1);
  await page.reload();
  await expect(receipt(page).locator("summary")).toHaveCount(1);
});
test("same-document Back renews private eligibility and discards old addresses", async ({
  page,
}) => {
  await checkout(page);
  await page.evaluate(() => (document.body.dataset.orderVisit = "same"));
  await page.getByRole("link", { name: "Return to your bag" }).click();
  await expect(page.getByRole("heading", { name: "Your bag." })).toBeVisible();
  await signIn(page, "employee");
  await page.goBack();
  await expect(page.getByRole("link", { name: "Save a delivery address" })).toBeVisible();
  await expect(page.getByText(/Test Lane/)).toHaveCount(0);
  await expect(page.locator("body")).toHaveAttribute("data-order-visit", "same");
});
test("order-enabled storefront does not advertise a simulated purchase", async ({ page }) => {
  for (const path of [
    "/products/google-pixel-8",
    "/shop",
    "/cart",
    "/checkout",
    "/",
    "/compare",
    "/about",
    "/collections/headphones",
  ]) {
    await page.goto(path);
    await expect(page.locator("body")).not.toContainText(
      /demo price|no purchases|not a live offer|no order or payment|not a place to purchase|prices are simulated|prices are for display only/i,
      { useInnerText: true },
    );
  }
});
