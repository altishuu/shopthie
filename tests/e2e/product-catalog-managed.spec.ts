import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// The dedicated config starts an isolated loopback provider; normal browser runs never use it.
test.skip(process.env.SHOPTHIE_CATALOG_BROWSER_TEST !== "1", "managed catalog fixture config only");

const state = {
  version: 1,
  cart: [
    { productId: "apple-airpods-max", variantId: "apple-airpods-max-photographed", quantity: 1 },
  ],
  wishlist: ["apple-airpods-max"],
};
const storageKey = "shopthie-commerce-v1";

// The loopback provider outlives Playwright's browser contexts and repeat trials.
test.beforeEach(async ({ request }) => {
  const reset = await request.post("http://127.0.0.1:3132/test/reset-catalog");
  expect(reset.ok()).toBe(true);
});

async function enterPrice(page: Page, value: string) {
  await page.bringToFront();
  const price = page.getByLabel("Display price (USD)");
  await expect(price).toBeEditable();
  await price.click();
  await expect(price).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(value);
  await expect(price).toHaveValue(value);
}

test("Owner edits with the keyboard; existing saved items use fresh prices for guests", async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  const guest = await browser.newContext({ baseURL });
  const store = await guest.newPage();
  await store.goto("/shop");
  await expect(
    store.locator('[data-product-card="apple-airpods-max"]').getByText("$449.00"),
  ).toBeVisible();
  await store.evaluate(
    ([key, data]) => localStorage.setItem(key, data),
    [storageKey, JSON.stringify(state)],
  );

  await page.goto("/admin/products");
  await page.bringToFront();
  const products = page.getByRole("region", { name: "Products", exact: true });
  const name = products.getByLabel("Name", { exact: true });
  await expect(name).toBeVisible();
  await expect(name).toBeEditable();
  await name.focus();
  await expect(name).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Fixture listening edit");
  await expect(name).toHaveValue("Fixture listening edit");
  await page.keyboard.press("Tab");
  const description = products.getByLabel("Description");
  await expect(description).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("Updated fixture description.");
  await expect(description).toHaveValue("Updated fixture description.");
  await page.keyboard.press("Tab");
  const price = products.getByLabel("Display price (USD)");
  await expect(price).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("123.45");
  await expect(price).toHaveValue("123.45");
  await page.keyboard.press("Tab");
  const save = products.getByRole("button", { name: "Save product" });
  await expect(save).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(products.getByRole("status")).toHaveText("Product saved.");
  expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );

  await store.reload();
  const card = store.locator('[data-product-card="apple-airpods-max"]');
  await expect(
    card.getByRole("link", { name: "Fixture listening edit", exact: true }),
  ).toBeVisible();
  await expect(card.getByText("$123.45")).toBeVisible();
  await card.getByRole("link", { name: "Fixture listening edit", exact: true }).click();
  await expect(
    store.getByRole("heading", { name: "Fixture listening edit", exact: true }),
  ).toBeVisible();
  await expect(store.getByText("Updated fixture description.", { exact: true })).toBeVisible();
  await expect(store.locator('[data-unit-price="12345"]')).toBeVisible();
  await store.goto("/cart");
  await expect(store.getByText("Fixture listening edit", { exact: true })).toBeVisible();
  await expect(store.locator('[data-cart-subtotal="12345"]')).toBeVisible();
  await store.goto("/wishlist");
  await expect(
    store.locator('[data-product-card="apple-airpods-max"]').getByText("$123.45"),
  ).toBeVisible();
  await store.goto("/checkout");
  await expect(store.getByRole("heading", { name: "Fixture listening edit" })).toBeVisible();
  await expect(store.getByText("$123.45")).toHaveCount(2);
  await store.getByRole("button", { name: "Complete demo" }).click();
  await expect(store.getByText(/No order was placed/)).toBeVisible();
  await store.goto("/cart");
  await expect(store.locator('[data-cart-subtotal="12345"]')).toBeVisible();
  await guest.close();

  const readOnly = await browser.newContext({ baseURL, javaScriptEnabled: false });
  const noScript = await readOnly.newPage();
  await noScript.goto("/shop");
  await expect(
    noScript.getByRole("link", { name: "Fixture listening edit", exact: true }),
  ).toBeVisible();
  await noScript.getByRole("link", { name: "Fixture listening edit", exact: true }).click();
  await expect(
    noScript.getByRole("heading", { name: "Fixture listening edit", exact: true }),
  ).toBeVisible();
  await expect(noScript.locator('[data-unit-price="12345"]')).toBeVisible();
  await readOnly.close();
});

test("over-precision USD is rejected without changing the saved price", async ({
  page,
  request,
  baseURL,
}) => {
  const response = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page.context().addCookies([
    { name: "shopthie-auth", value: await response.text(), url: baseURL!, httpOnly: true },
  ]);
  await page.goto("/admin/products");
  const price = page.getByLabel("Display price (USD)");
  const status = page.getByRole("region", { name: "Products" }).getByRole("status");
  await expect(price).toBeVisible();
  await expect(price).toHaveValue("449.00");
  await enterPrice(page, "12345.678");
  await page.getByRole("button", { name: "Save product" }).click();
  await expect(status).toHaveText(/enter a name, description and valid USD price/i);
  await expect(price).toHaveValue("12345.678");
  await page.reload();
  await expect(price).toHaveValue("449.00");
});

test("invalid and stale submissions cannot overwrite the saved product", async ({
  page,
  request,
  baseURL,
}) => {
  const response = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await response.text(), url: baseURL!, httpOnly: true },
    ]);
  await page.goto("/admin/products");
  const stale = await page.context().newPage();
  try {
    await stale.goto("/admin/products");
    for (const tab of [page, stale]) {
      const choice = tab.getByLabel("Product", { exact: true });
      await expect(choice).toBeEnabled();
      await choice.selectOption("sonos-play-1");
      await expect(tab.getByLabel("Name", { exact: true })).toHaveValue("PLAY:1");
      await expect(tab.getByLabel("Display price (USD)")).toHaveValue("149.00");
    }
    await enterPrice(stale, "1.234");
    await stale.getByRole("button", { name: "Save product" }).click();
    await expect(stale.getByText(/enter a name, description and valid USD price/i)).toBeVisible();
    await enterPrice(page, "99999.99");
    await page.getByRole("button", { name: "Save product" }).click();
    await expect(page.getByText("Product saved.", { exact: true })).toBeVisible();
    await enterPrice(stale, "200.01");
    await stale.getByRole("button", { name: "Save product" }).click();
    await expect(stale.getByText(/this product has changed/i)).toBeVisible();
    await expect(stale.getByRole("button", { name: "Save product" })).toBeDisabled();
    await stale.getByRole("button", { name: "Reload saved values" }).click();
    await expect(stale.getByLabel("Display price (USD)")).toHaveValue("99999.99");
  } finally {
    await stale.close();
  }
});

test("an unavailable managed snapshot hides prices and keeps saved identifiers intact", async ({
  page,
  request,
}) => {
  await page.goto("/cart");
  await page.evaluate(
    ([key, data]) => localStorage.setItem(key, data),
    [storageKey, JSON.stringify(state)],
  );
  const offline = await request.post("http://127.0.0.1:3132/test/public/off");
  expect(offline.ok()).toBe(true);
  try {
    await page.reload();
    await expect(page.getByText(/product catalog is temporarily unavailable/i)).toBeVisible();
    await expect(page.locator("[data-cart-subtotal]")).toHaveCount(0);
    await expect(page.getByText(/TEST: provider detail/)).toHaveCount(0);
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(
      JSON.stringify(state),
    );
  } finally {
    const restored = await request.post("http://127.0.0.1:3132/test/public/on");
    expect(restored.ok()).toBe(true);
  }
  await page.reload();
  await expect(page.locator("[data-cart-subtotal]")).toBeVisible();
});

test("Admin and Customer cannot open the editor, and guests are sent to login", async ({
  page,
  baseURL,
  request,
}) => {
  await page.goto("/admin/products");
  await expect(page).toHaveURL(/\/login$/);
  for (const role of ["admin", "customer"]) {
    const response = await request.get(`http://127.0.0.1:3132/test/session/${role}`);
    await page
      .context()
      .addCookies([
        { name: "shopthie-auth", value: await response.text(), url: baseURL!, httpOnly: true },
      ]);
    await page.goto("/admin/products");
    const products = page.getByRole("region", { name: "Products", exact: true });
    const alert = products.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toHaveText("Catalog editing is not available to this account.");
    await expect(products.getByRole("button", { name: "Save product" })).toHaveCount(0);
  }
});
