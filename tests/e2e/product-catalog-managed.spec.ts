import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { products } from "../../src/data/products";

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
  const privateResponse = await page.request.get("/admin/products", {
    headers: { "User-Agent": "Slackbot" },
  });
  expect(privateResponse.status()).toBe(200);
  expect(new URL(privateResponse.url()).pathname).toBe("/admin/products");
  expect((await privateResponse.text()).split("</head>")[0]).toContain(
    '<meta name="robots" content="noindex, nofollow"',
  );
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

  await store.goto("/shop?brand=apple&minPrice=123.45&maxPrice=123.45&sort=price-desc");
  await expect(store.getByLabel("Filter by brand")).toHaveValue("Apple");
  await expect(store.locator("[data-product-card]")).toHaveCount(1);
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

  const document = await request.get("/products/apple-airpods-max", {
    headers: { "User-Agent": "Slackbot" },
  });
  expect(document.status()).toBe(200);
  const head = (await document.text()).split("</head>")[0];
  expect(head).toContain("<title>Apple Fixture listening edit · Shopthie</title>");
  expect(head).toContain(
    '<meta name="description" content="Demo catalog: Updated fixture description."',
  );
  expect(head).not.toContain("A sculptural over-ear silhouette");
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
  expect(await store.evaluate((key) => JSON.parse(localStorage.getItem(key)!), storageKey)).toEqual(
    state,
  );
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

test("price review is local, exact and scoped to the selected product", async ({
  page,
  request,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  await page.goto("/admin/products");
  const name = page.getByLabel("Name", { exact: true });
  const description = page.getByLabel("Description", { exact: true });
  const price = page.getByLabel("Display price (USD)");
  const chip = page.getByLabel("Chip", { exact: true });
  const preview = page.getByRole("group", { name: "Price review" });
  const revert = page.getByRole("button", { name: "Revert price" });
  await expect(price).toBeEditable();
  let posts = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/admin/products") posts++;
  });
  await expect(preview).toContainText("Saved$449.00", { timeout: 3000 });
  await expect(preview).toContainText("Unchanged");
  await name.fill("Local name");
  await description.fill("Local description");
  await chip.selectOption("omit");
  for (const [input, expected] of [
    ["0", "$0.00"],
    ["0.01", "$0.01"],
    ["99999.99", "$99,999.99"],
    ["449", "$449.00"],
  ]) {
    await price.fill(input);
    await expect(preview).toContainText(`Proposed${expected}`);
  }
  for (const input of ["1.234", "1e3", "100000", "-1", "00", "1."]) {
    await price.fill(input);
    await expect(price).toHaveAttribute("aria-invalid", "true");
    await expect(preview).toContainText("Proposed—");
    await price.press("Enter");
  }
  await revert.press("Enter");
  await expect(price).toBeFocused();
  await expect(price).toHaveValue("449.00");
  await expect(name).toHaveValue("Local name");
  await expect(description).toHaveValue("Local description");
  await expect(chip).toHaveValue("omit");
  await price.fill("4.99");
  await page.getByLabel("Product", { exact: true }).selectOption("sonos-play-1");
  await expect(preview).toContainText("Proposed$149.00");
  await expect(revert).toBeDisabled();
  expect(posts).toBe(0);
  await price.fill("0.01");
  await price.press("Enter");
  await expect(page.getByText("Product saved.", { exact: true })).toBeVisible();
  await expect(preview).toContainText("Saved$0.01");
  expect(posts).toBe(1);
  await price.fill("0");
  await expect(page.getByText("Product saved.", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Hide product", exact: true }).click();
  await expect(page.getByText("Product hidden.", { exact: true })).toBeVisible();
  await expect(preview).toContainText("Proposed$0.00");
  await expect(price).toHaveValue("0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(
    (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => v.id),
  ).toEqual([]);
});

test.describe("desktop pricing", () => {
  test.use({
    isMobile: false,
    hasTouch: false,
    viewport: { width: 1366, height: 820 },
    reducedMotion: "no-preference",
  });
  test("generated cents preview and one keyboard commit despite repeated Enter (seed 50004)", async ({
    page,
    request,
    baseURL,
  }) => {
    const session = await request.get("http://127.0.0.1:3132/test/session/owner");
    await page
      .context()
      .addCookies([
        { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
      ]);
    await page.goto("/admin/products");
    const price = page.getByLabel("Display price (USD)");
    await expect(price).toBeEditable();
    await page.getByLabel("Name", { exact: true }).fill("A".repeat(120));
    const review = page.getByRole("group", { name: "Price review" });
    let seed = 50004;
    for (let i = 0; i < 24; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const digits = String(seed % 10000000).padStart(3, "0");
      const input = `${digits.slice(0, -2)}.${digits.slice(-2)}`;
      await price.fill(input);
      await expect(review).toContainText(`Proposed$${input.replace(/(\d)(?=\d{3}\.)/, "$1,")}`);
      await price.fill(input + "1");
      await expect(review).toContainText("Proposed—");
    }
    await price.fill("99999.99");
    const release = Promise.withResolvers<void>();
    let posts = 0;
    await page.route("**/admin/products", async (route) => {
      if (route.request().method() === "POST") {
        posts++;
        await release.promise;
      }
      await route.continue();
    });
    try {
      await price.press("Tab");
      const save = page.getByRole("button", { name: "Save product", exact: true });
      await expect(save).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(price).not.toBeEditable();
      await page.keyboard.press("Enter");
    } finally {
      release.resolve();
    }
    await expect(review).toContainText("Saved$99,999.99");
    await expect(page.getByRole("main").getByRole("status")).toHaveText("Product saved.");
    expect(posts).toBe(1);
    for (const width of [1366, 320]) {
      await page.setViewportSize({ width, height: 820 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      expect(
        (await new AxeBuilder({ page }).include("main").analyze()).violations.map((v) => v.id),
      ).toEqual([]);
    }
  });
});

test("over-precision USD is rejected without changing the saved price", async ({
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
    const preview = stale.getByRole("group", { name: "Price review" });
    await expect(preview).toContainText("Saved$149.00");
    await expect(preview).toContainText("Proposed$200.01");
    await expect(stale.getByRole("button", { name: "Save product" })).toBeDisabled();
    await stale.getByRole("button", { name: "Reload saved values" }).press("Enter");
    await expect(stale.getByLabel("Display price (USD)")).toHaveValue("99999.99");
    await expect(preview).toContainText("Unchanged");
    await expect(stale.getByLabel("Product", { exact: true })).toBeFocused({ timeout: 3000 });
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

test("hide and restore update an open guest through storefront links and preserve saved IDs", async ({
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
  const [hidden, visible] = products;
  const url = `/products/${hidden.slug}`;
  const card = `[data-product-card="${hidden.slug}"]`;
  const saved = {
    ...state,
    cart: [
      ...state.cart,
      { productId: visible.id, variantId: visible.variants[0].id, quantity: 1 },
    ],
    wishlist: [...state.wishlist, visible.id],
  };
  const guest = await browser.newContext({ baseURL });
  const store = await guest.newPage();
  const stale = await page.context().newPage();
  const noScript = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    await store.addInitScript(
      ([key, data]) => localStorage.setItem(key, data),
      [storageKey, JSON.stringify(saved)],
    );
    await store.goto("/shop");
    await expect(store.locator(card)).toBeVisible();
    const preview = store.getByRole("button", { name: `Preview ${hidden.brand} ${hidden.name}` });
    await expect(preview).toBeEnabled();
    await expect(store.locator("#bag-count")).toHaveText("2 items in your demo bag");
    const originalDocument = await store.evaluateHandle(() => document);
    const expectSameDocument = async () =>
      expect(await store.evaluate((original) => original === document, originalDocument)).toBe(
        true,
      );
    await page.goto("/admin/products");
    await stale.goto("/admin/products");
    await page.bringToFront();
    const hide = page.getByRole("button", { name: "Hide product", exact: true });
    await expect(hide).toBeEnabled();
    await hide.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Product hidden.", { exact: true })).toBeVisible();
    await expect(page.getByText(/Hidden from the storefront/)).toBeVisible();
    await stale.getByRole("button", { name: "Hide product" }).click();
    await expect(stale.getByText(/this product has changed/i)).toBeVisible();
    await stale.getByRole("button", { name: "Reload saved values" }).click();
    await expect(stale.getByRole("button", { name: "Restore product" })).toBeEnabled();

    const guestNoJS = await noScript.newPage();
    expect((await guestNoJS.goto("/not-a-storefront-route"))?.status()).toBe(404);
    const notFound = await guestNoJS.goto(url);
    expect(notFound?.status()).toBe(404);
    await expect(guestNoJS.locator(".product-title")).toHaveCount(0);
    await expect(guestNoJS.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
    const hiddenResponse = await request.get(url, { headers: { "User-Agent": "Slackbot" } });
    const hiddenHead = (await hiddenResponse.text()).split("</head>")[0];
    expect(hiddenResponse.status()).toBe(404);
    expect(hiddenHead).toContain('name="robots" content="noindex');
    expect(hiddenHead).not.toContain(hidden.name);
    expect(hiddenHead).not.toContain("A sculptural over-ear silhouette");
    const freshGuest = await guest.newPage();
    expect((await freshGuest.goto(url))?.status()).toBe(404);
    await expect(freshGuest.getByRole("heading", { name: /Nothing here/ })).toBeVisible();
    await freshGuest.close();
    await guestNoJS.goto("/");
    await expect(guestNoJS.locator(`main a[href="${url}"]`)).toHaveCount(0);
    await expect(guestNoJS.locator("main")).not.toContainText(hidden.name);
    await guestNoJS.goto("/collections/headphones");
    await expect(guestNoJS.locator(card)).toHaveCount(0);
    await expect(guestNoJS.locator(`[data-product-card="${visible.slug}"]`)).toBeVisible();

    await store.locator(".site-header").getByRole("link", { name: "Wishlist" }).click();
    await expect(store).toHaveURL(/\/wishlist$/);
    await expect(store.getByText("1 saved product", { exact: true })).toBeVisible();
    await expect(store.locator(card)).toHaveCount(0);
    await expect(store.locator("#bag-count")).toHaveText("1 item in your demo bag");
    await store.goBack();
    await expect(store).toHaveURL(/\/shop$/);
    await expect(store.locator(card)).toHaveCount(0);
    await expect(preview).toHaveCount(0);
    await store.goForward();
    await expect(store).toHaveURL(/\/wishlist$/);
    await store.locator("footer").getByRole("link", { name: "Shop", exact: true }).click();
    await expect(store).toHaveURL(/\/shop$/);
    await expect(store.locator(`[data-product-card="${visible.slug}"]`)).toBeVisible();
    await expect(store.locator(card)).toHaveCount(0);
    await expect(store.locator("#bag-count")).toHaveText("1 item in your demo bag");
    await store.getByRole("button", { name: "Open bag" }).click();
    const bag = store.getByRole("dialog");
    await expect(bag.locator("[data-cart-line]")).toHaveCount(1);
    await expect(bag.locator(`[data-cart-subtotal="${visible.priceMinor}"]`)).toBeVisible();
    await bag.getByRole("link", { name: "Continue to demo checkout" }).click();
    await expect(store).toHaveURL(/\/checkout$/);
    await expect(store.locator(".checkout-item")).toHaveCount(1);
    await expect(store.locator(".checkout-summary")).not.toContainText(hidden.name);
    await expectSameDocument();
    expect(await store.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(
      JSON.stringify(saved),
    );

    await request.post("http://127.0.0.1:3132/test/public/off");
    expect((await guestNoJS.goto(url))?.status()).toBe(200);
    await expect(guestNoJS.getByText(/product catalog is temporarily unavailable/i)).toBeVisible();
    await expect(
      guestNoJS.getByRole("navigation", { name: "Breadcrumb" }).getByRole("listitem"),
    ).toHaveText(["Home", "Shop", "Catalog unavailable"]);
    const unavailable = await request.get(url, { headers: { "User-Agent": "Slackbot" } });
    const unavailableHead = (await unavailable.text()).split("</head>")[0];
    expect(unavailableHead).toContain("<title>Catalog temporarily unavailable · Shopthie</title>");
    expect(unavailableHead).not.toContain(hidden.name);
    expect(unavailableHead).not.toContain("A sculptural over-ear silhouette");
    await store.locator(".site-header").getByRole("link", { name: "Wishlist" }).click();
    await expect(store).toHaveURL(/\/wishlist$/);
    await expect(store.getByText(/product catalog is temporarily unavailable/i)).toBeVisible();
    await expect(store.locator("#bag-count")).toHaveText("Bag count unavailable");
    expect(await store.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(
      JSON.stringify(saved),
    );
    await request.post("http://127.0.0.1:3132/test/public/on");

    await store.locator("footer").getByRole("link", { name: "Shop", exact: true }).click();
    await expect(store.locator(`[data-product-card="${visible.slug}"]`)).toBeVisible();
    await store.getByRole("button", { name: "Open bag" }).click();
    await bag.getByRole("link", { name: "View your bag" }).click();
    await expect(store).toHaveURL(/\/cart$/);
    await store.getByRole("button", { name: new RegExp(`Remove ${visible.name}`) }).click();
    await expect(store.getByText(/Hidden items are still saved/i)).toBeVisible();
    await expect(store.locator("[data-cart-subtotal]")).toHaveCount(0);
    expect(
      await store.evaluate((key) => JSON.parse(localStorage.getItem(key)!).cart, storageKey),
    ).toEqual(state.cart);

    await page.getByRole("button", { name: "Restore product" }).click();
    await expect(page.getByText("Product restored.", { exact: true })).toBeVisible();
    expect((await guestNoJS.goto(url))?.status()).toBe(200);
    await expect(guestNoJS.getByRole("heading", { name: hidden.name, exact: true })).toBeVisible();
    await store.locator(".site-header").getByRole("link", { name: "Wishlist" }).click();
    await expect(store).toHaveURL(/\/wishlist$/);
    await expect(store.locator(card)).toBeVisible();
    await expect(store.locator("#bag-count")).toHaveText("1 item in your demo bag");
    await store.getByRole("button", { name: "Open bag" }).click();
    await expect(bag.locator(`[data-cart-subtotal="${hidden.priceMinor}"]`)).toBeVisible();
    await bag.getByRole("link", { name: "Continue to demo checkout" }).click();
    await expect(store.locator(".checkout-summary")).toContainText(hidden.name);
    await store.locator("footer").getByRole("link", { name: "Shop", exact: true }).click();
    await expect(store.locator(card)).toBeVisible();
    await expect(preview).toBeEnabled();
    await store.locator(card).getByRole("link", { name: hidden.name, exact: true }).click();
    await expect(store).toHaveURL(new RegExp(`${url}$`));
    await expect(store.getByRole("heading", { name: hidden.name, exact: true })).toBeVisible();
    await expectSameDocument();
  } finally {
    await request.post("http://127.0.0.1:3132/test/public/on");
    await Promise.all([guest.close(), stale.close(), noScript.close()]);
  }
});

test("Owner can unlist and relist a verified specification without altering the demo product", async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  const guest = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    await page.goto("/admin/products");
    const chip = page.getByLabel("Chip", { exact: true });
    const save = page.getByRole("button", { name: "Save specifications" });
    await expect(chip).toBeEnabled();
    await expect(chip).toHaveValue("list");
    await expect(page.getByLabel("Battery", { exact: true })).toHaveCount(0);
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
    const storefront = await guest.newPage();
    const route = "/products/apple-airpods-max";
    const assertChip = async (value: string) => {
      expect((await storefront.goto(route))?.status()).toBe(200);
      const details = storefront.locator("#product-details");
      await details.locator("summary").click();
      await expect(
        details.locator("dl > div").filter({ hasText: "Chip" }).locator("dd"),
      ).toHaveText(value);
      await expect(
        details.locator("dl > div").filter({ hasText: "Battery" }).locator("dd"),
      ).toHaveText("Not listed");
      await expect(
        storefront
          .locator(".pd-story-specifications > div")
          .filter({ hasText: "Chip" })
          .locator("dd"),
      ).toHaveText(value);
      await expect(storefront.locator('[data-unit-price="44900"]')).toBeVisible();
      await expect(storefront.getByRole("combobox", { name: "Product option" })).toHaveValue(
        "apple-airpods-max-photographed",
      );
    };
    await assertChip("Apple H1 in each ear cup");
    await page.bringToFront();
    await chip.focus();
    await page.keyboard.press("End");
    await expect(chip).toHaveValue("omit");
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Noise control", { exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(save).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Specifications saved.", { exact: true })).toBeVisible();
    await assertChip("Not listed");
    await page.reload();
    await expect(chip).toHaveValue("omit");
    await chip.selectOption("list");
    await save.click();
    await expect(page.getByText("Specifications saved.", { exact: true })).toBeVisible();
    await assertChip("Apple H1 in each ear cup");
    await page.getByLabel("Product", { exact: true }).selectOption("bose-quietcomfort-25");
    await expect(chip).toHaveCount(0);
    await expect(page.getByLabel("Battery", { exact: true })).toHaveValue("list");
    await page.getByLabel("Product", { exact: true }).selectOption("google-pixel-8");
    await expect(save).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test("keyboard saves preserve the other catalog form draft in the same document", async ({
  page,
  request,
  baseURL,
}) => {
  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  await page.goto("/admin/products");
  await page.bringToFront();
  const name = page.getByLabel("Name", { exact: true });
  const description = page.getByLabel("Description", { exact: true });
  const price = page.getByLabel("Display price (USD)");
  const chip = page.getByLabel("Chip", { exact: true });
  const saveSpecs = page.getByRole("button", { name: "Save specifications" });
  const saveProduct = page.getByRole("button", { name: "Save product" });
  const choice = page.getByLabel("Product", { exact: true });
  const selectedProduct = choice.locator("option:checked");
  const documentHandle = await page.evaluateHandle(() => document);
  const draftName = "AirPods Max display draft";
  const draftDescription = "Local display draft description.";

  await expect(name).toBeEditable();
  await name.fill(draftName);
  await description.fill(draftDescription);
  await price.fill("450.25");
  await chip.selectOption("omit");
  await saveSpecs.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Specifications saved.", { exact: true })).toBeVisible();
  await expect(name).toHaveValue(draftName);
  await expect(description).toHaveValue(draftDescription);
  await expect(price).toHaveValue("450.25");
  await expect(saveSpecs).toBeFocused();
  await expect(selectedProduct).toHaveText("AirPods Max (apple-airpods-max)");

  await chip.selectOption("list");
  await name.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Product saved.", { exact: true })).toBeVisible();
  await expect(selectedProduct).toHaveText(`${draftName} (apple-airpods-max)`);
  await expect(chip).toHaveValue("list");
  await expect(saveProduct).toBeFocused();
  expect(await documentHandle.evaluate((initial) => initial === document)).toBe(true);
  await documentHandle.dispose();

  await page.reload();
  await expect(name).toHaveValue(draftName);
  await expect(description).toHaveValue(draftDescription);
  await expect(price).toHaveValue("450.25");
  await expect(chip).toHaveValue("omit");
});

for (const publication of ["battery omitted", "product hidden"] as const) {
  test(`headphone buying guide does not disclose Bose battery when ${publication}`, async ({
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
    await page.goto("/admin/products");
    await page.getByLabel("Product", { exact: true }).selectOption("bose-quietcomfort-25");

    const guest = await browser.newContext({ baseURL, javaScriptEnabled: false });
    try {
      const store = await guest.newPage();
      const boseRoute = "/products/bose-quietcomfort-25";
      if (publication === "battery omitted") {
        await page.getByLabel("Battery", { exact: true }).selectOption("omit");
        await page.getByRole("button", { name: "Save specifications" }).click();
        await expect(page.getByText("Specifications saved.", { exact: true })).toBeVisible();
        await store.goto(boseRoute);
        const details = store.locator("#product-details");
        await details.locator("summary").click();
        await expect(
          details.locator("dl > div").filter({ hasText: "Battery" }).locator("dd"),
        ).toHaveText("Not listed");
      } else {
        await page.getByRole("button", { name: "Hide product", exact: true }).click();
        await expect(page.getByText("Product hidden.", { exact: true })).toBeVisible();
        await store.goto("/products/apple-airpods-max");
        const related = store.getByRole("region", { name: "Good company." });
        await expect(related).toBeVisible();
        await expect(related.locator(`a[href="${boseRoute}"]`)).toHaveCount(0);
      }

      const guide = store.getByRole("region", { name: "A considered way to compare headphones." });
      await expect(guide).toBeVisible();
      await expect(guide.getByRole("listitem").filter({ hasText: /battery/i })).toBeVisible();
      await expect(guide).not.toContainText(/\bAAA\b|QuietComfort|\bBose\b/i);
    } finally {
      await guest.close();
    }
  });
}

test("flagship follows published names, price, omissions and visibility at 320px", async ({
  page,
  request,
  browser,
  baseURL,
}) => {
  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  await page.goto("/admin/products");
  const name = "Acoustic reference edition ".repeat(4).trim();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await enterPrice(page, "345.67");
  await page.getByRole("button", { name: "Save product", exact: true }).click();
  await expect(page.getByText("Product saved.", { exact: true })).toBeVisible();
  for (const label of ["Chip", "Noise control"])
    await page.getByLabel(label, { exact: true }).selectOption("omit");
  await page.getByRole("button", { name: "Save specifications" }).click();
  await expect(page.getByText("Specifications saved.", { exact: true })).toBeVisible();
  const guest = await browser.newPage({
    baseURL,
    viewport: { width: 320, height: 740 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "no-preference",
  });
  try {
    await guest.goto("/");
    const story = guest.locator("[data-headphone-story]");
    await expect(guest.locator("html")).toHaveAttribute("data-intro-state", "complete");
    await expect(story).toContainText(name);
    await expect(story).toContainText("$345.67");
    const top = await story.evaluate((el) => el.getBoundingClientRect().top + scrollY);
    for (const [offset, id] of [
      [0, "form"],
      [360, "detail"],
      [850, "control"],
    ] as const) {
      await guest.evaluate((top) => scrollTo(0, top), top + offset);
      await expect(story).toHaveAttribute("data-scene", id);
      await expect(story).not.toContainText(
        /Apple H1|Active Noise Cancellation|Transparency mode|ANC|battery/i,
      );
      const link = story.getByRole("link", { name: new RegExp(name) });
      await expect(link).toBeInViewport({ ratio: 0.99 });
      await expect(story.locator("canvas")).toBeInViewport({ ratio: 0.99 });
      const bounds = await link.boundingBox();
      const meta = await story.locator(".headphone-story-meta").boundingBox();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(meta!.y);
      expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320,
      );
    }
    await page.bringToFront();
    await page.getByRole("button", { name: "Hide product", exact: true }).click();
    await expect(page.getByText("Product hidden.", { exact: true })).toBeVisible();
    await guest.reload();
    await expect(story).toHaveCount(0);
    await expect(
      guest.locator('#flagship a[href="/products/apple-airpods-max"], #flagship img'),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Restore product", exact: true }).click();
    await expect(page.getByText("Product restored.", { exact: true })).toBeVisible();
    await guest.reload();
    await expect(story).toContainText(name);
    expect((await request.post("http://127.0.0.1:3132/test/public/off")).ok()).toBe(true);
    await guest.reload();
    await expect(story).toHaveCount(0);
    await expect(guest.locator("#flagship")).not.toContainText(name);
  } finally {
    await request.post("http://127.0.0.1:3132/test/public/on");
    await guest.close();
  }
});

test("guest comparison reflects saved display fields, hidden products and snapshot outages", async ({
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
  const guest = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const store = await guest.newPage();
    await store.goto("/shop");
    await store.getByRole("link", { name: "Compare headphones", exact: true }).click();
    await store.getByLabel("First headphone").selectOption("apple-airpods-max");
    await store.getByLabel("Second headphone").selectOption("bose-quietcomfort-25");
    await store.getByRole("button", { name: "Compare", exact: true }).click();
    const table = store.getByRole("table", { name: "Headphone comparison" });
    await expect(table.getByRole("cell", { name: "$449.00", exact: true })).toBeVisible();
    await expect(table.getByRole("cell", { name: "Apple H1 in each ear cup" })).toBeVisible();

    await page.goto("/admin/products");
    await page.getByLabel("Name", { exact: true }).fill("Fixture comparison edit");
    await enterPrice(page, "345.67");
    await page.getByRole("button", { name: "Save product", exact: true }).click();
    await expect(page.getByText("Product saved.", { exact: true })).toBeVisible();
    await page.getByLabel("Chip", { exact: true }).selectOption("omit");
    await page.getByRole("button", { name: "Save specifications" }).click();
    await expect(page.getByText("Specifications saved.", { exact: true })).toBeVisible();
    await store.reload();
    await expect(
      table.getByRole("columnheader", { name: "Apple Fixture comparison edit" }),
    ).toBeVisible();
    await expect(table.getByRole("cell", { name: "$345.67", exact: true })).toBeVisible();
    await expect(table.getByRole("row", { name: /^Chip/ }).getByRole("cell").first()).toHaveText(
      "Not listed",
    );

    await page.getByRole("button", { name: "Hide product", exact: true }).click();
    await expect(page.getByText("Product hidden.", { exact: true })).toBeVisible();
    await store.reload();
    await expect(store.getByText(/selections are unavailable/i)).toBeVisible();
    await expect(store.getByText(/fewer than two headphones/i)).toBeVisible();
    await expect(table).toHaveCount(0);
    await expect(
      store.getByRole("main").getByText(/Fixture comparison edit|AirPods Max|\$345\.67|\$449\.00/),
    ).toHaveCount(0);

    await page.getByRole("button", { name: "Restore product", exact: true }).click();
    await expect(page.getByText("Product restored.", { exact: true })).toBeVisible();
    await store.reload();
    await expect(table.getByRole("cell", { name: "$345.67", exact: true })).toBeVisible();

    expect((await request.post("http://127.0.0.1:3132/test/public/off")).ok()).toBe(true);
    try {
      await store.reload();
      await expect(store.getByText(/product catalog is temporarily unavailable/i)).toBeVisible();
      await expect(table).toHaveCount(0);
      await expect(store.getByLabel("First headphone")).toHaveCount(0);
    } finally {
      expect((await request.post("http://127.0.0.1:3132/test/public/on")).ok()).toBe(true);
    }
  } finally {
    await guest.close();
  }
});

test("Admin and Customer cannot open the editor, and guests are sent to login", async ({
  page,
  baseURL,
  request,
}) => {
  await page.goto("/admin/products");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fproducts$/);
  await expect(page.getByRole("region", { name: "Catalog overview" })).toHaveCount(0);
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
    await expect(page.getByRole("region", { name: "Catalog overview" })).toHaveCount(0);
    await expect(products.getByRole("button", { name: "Save product" })).toHaveCount(0);
    await expect(products.getByRole("button", { name: "Save specifications" })).toHaveCount(0);
    await expect(
      products.getByRole("button", { name: /hide product|restore product/i }),
    ).toHaveCount(0);
  }
});

test.describe("Owner catalog overview", () => {
  test.use({ viewport: { width: 320, height: 720 } });

  test("shows current storefront visibility and actionable verified omissions", async ({
    page,
    request,
    baseURL,
  }) => {
    const session = await request.get("http://127.0.0.1:3132/test/session/owner");
    await page
      .context()
      .addCookies([
        { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
      ]);
    await page.goto("/admin");
    await page
      .getByRole("navigation", { name: "Available staff tools" })
      .getByRole("link", { name: "Products", exact: true })
      .click();
    const overview = page.getByRole("region", { name: "Catalog overview", exact: true });
    await expect(overview).toBeVisible();
    const count = (label: RegExp) =>
      overview.locator("dt").filter({ hasText: label }).locator("xpath=following-sibling::dd");
    const visible = count(/^Visible products$/);
    const hidden = count(/^Hidden products$/);
    await expect(visible).toHaveText(String(products.length));
    await expect(hidden).toHaveText("0");
    await expect(overview.getByText("No hidden products.")).toBeVisible();
    await expect(
      overview.getByText("No verified specifications are unlisted on visible products."),
    ).toBeVisible();

    const editor = overview.getByRole("link", { name: "Go to product editor" });
    await editor.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Product editor" })).toBeFocused();
    await page.keyboard.press("Tab");
    const choice = page.getByLabel("Product", { exact: true });
    await expect(choice).toBeFocused();
    await choice.selectOption("apple-airpods-max");
    await page.getByLabel("Noise control", { exact: true }).selectOption("omit");
    await page.getByRole("button", { name: "Save specifications" }).click();
    await expect(page.getByText("Specifications saved.")).toBeVisible();
    const omissions = overview.getByRole("list", { name: "Unlisted verified specifications" });
    await expect(omissions.getByRole("listitem")).toHaveText([
      "AirPods Max (apple-airpods-max): Noise control",
    ]);

    await page.getByRole("button", { name: "Hide product", exact: true }).click();
    await expect(hidden).toHaveText("1");
    await expect(visible).toHaveText(String(products.length - 1));
    await expect(
      overview.getByRole("list", { name: "Hidden products" }).getByRole("listitem"),
    ).toHaveText(["AirPods Max (apple-airpods-max)"]);
    await expect(omissions).toHaveCount(0);
    expect(await overview.evaluate((region) => region.scrollWidth)).toBeLessThanOrEqual(
      await overview.evaluate((region) => region.clientWidth),
    );
    expect(
      (await new AxeBuilder({ page }).include("#catalog-overview").analyze()).violations,
    ).toEqual([]);

    await page.getByRole("button", { name: "Restore product", exact: true }).click();
    await expect(hidden).toHaveText("0");
    await expect(omissions.getByRole("listitem")).toHaveCount(1);
    const response = await page.request.get("/admin/products", {
      headers: { "User-Agent": "Slackbot" },
    });
    const html = await response.text();
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(html.split("</head>")[0]).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(html).toContain('id="catalog-overview"');
  });

  test("requires completed Owner MFA and never substitutes counts for an unavailable read", async ({
    page,
    request,
    baseURL,
  }) => {
    const overview = page.getByRole("region", { name: "Catalog overview" });
    const useSession = async (role: "owner-aal1" | "owner") => {
      const session = await request.get(`http://127.0.0.1:3132/test/session/${role}`);
      expect(session.ok()).toBe(true);
      await page
        .context()
        .addCookies([
          { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
        ]);
    };
    await useSession("owner-aal1");
    await page.goto("/admin/products");
    await expect(page).toHaveURL(/\/account\/security$/);
    await expect(overview).toHaveCount(0);

    await useSession("owner");
    await page.goto("/admin/products");
    await expect(overview).toBeVisible();
    expect((await request.post("http://127.0.0.1:3132/test/editor/off")).ok()).toBe(true);
    await page.reload();
    await expect(
      page.getByRole("region", { name: "Products", exact: true }).getByRole("alert"),
    ).toHaveText("Catalog editing is temporarily unavailable.");
    await expect(overview).toHaveCount(0);
    await expect(page.getByText(/TEST: private provider detail/)).toHaveCount(0);
  });
});

test.describe("Owner catalog change history", () => {
  test.use({ viewport: { width: 320, height: 720 } });

  test("reads a bounded page and follows older changes at 320px", async ({
    page,
    request,
    baseURL,
  }) => {
    const session = await request.get("http://127.0.0.1:3132/test/session/owner");
    const cookie = await session.text();
    await page
      .context()
      .addCookies([{ name: "shopthie-auth", value: cookie, url: baseURL!, httpOnly: true }]);
    await page.goto("/admin/products");
    const link = page.getByRole("link", { name: "Catalog change history" });
    await expect(link).toBeVisible();
    await link.focus();
    await link.press("Enter");
    await expect(page).toHaveURL(/\/admin\/products\/history$/);
    const panel = page.getByRole("region", { name: "Catalog change history" });
    await expect(page.getByText("No catalog changes recorded yet.")).toBeVisible();
    const { access_token } = JSON.parse(Buffer.from(cookie.slice(7), "base64url").toString());
    for (let revision = 0; revision < 21; revision++) {
      const result = await request.post(
        "http://127.0.0.1:3132/rest/v1/rpc/shopthie_catalog_update",
        {
          headers: { Authorization: `Bearer ${access_token}` },
          data: {
            p_id: "apple-airpods-max",
            p_revision: revision,
            p_name: "Synthetic private edit",
            p_description: "Fixture text does not belong in the history",
            p_price_minor: 12345 + revision,
          },
        },
      );
      expect(await result.json()).toBe("saved");
    }
    const history = await page.reload();
    expect(history?.headers()["cache-control"]).toContain("no-store");
    const events = page.getByRole("list", { name: "Catalog changes" }).getByRole("listitem");
    await expect(events).toHaveCount(20);
    await expect(events.first()).toContainText("Revision 21");
    await expect(events.last()).toContainText("Revision 2");
    await expect(events.first()).toContainText("Display price");
    await expect(events.first().locator("time")).toHaveAttribute("datetime", /T.*Z$/);
    await expect(page.getByText(/Synthetic private edit|Fixture text does not belong/)).toHaveCount(
      0,
    );
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.getByRole("link", { name: "Older changes" }).click();
    await expect(events).toHaveCount(1);
    await expect(events.first()).toContainText("Revision 1");
    await expect(events.first()).toContainText("Name, Description, Display price");
    await expect(page.getByRole("link", { name: "Older changes" })).toHaveCount(0);
    await page.getByRole("link", { name: "Latest changes" }).click();
    await expect(events).toHaveCount(20);
    await page.goto("/admin/products/history?product=apple-airpods-max&revision=999");
    await expect(panel.getByRole("alert")).toHaveText("This catalog history page is invalid.");
    await page.goto("/admin/products/history?product=apple-airpods-max&revision=1&revision=2");
    await expect(panel.getByRole("alert")).toHaveText("This catalog history page is invalid.");
    await page.context().clearCookies();
    await page.reload();
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fproducts%2Fhistory$/);
    await expect(events).toHaveCount(0);
  });
});

test("guests, Admin, and Customer cannot read catalog change history", async ({
  page,
  request,
  baseURL,
}) => {
  await page.goto("/admin/products/history?product=apple-airpods-max&revision=1");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fproducts%2Fhistory$/);
  for (const role of ["admin", "customer"]) {
    const session = await request.get(`http://127.0.0.1:3132/test/session/${role}`);
    await page
      .context()
      .addCookies([
        { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
      ]);
    await page.goto("/admin/products");
    await expect(page.getByRole("region", { name: "Products" }).getByRole("alert")).toHaveText(
      "Catalog editing is not available to this account.",
    );
    await expect(page.getByRole("link", { name: "Catalog change history" })).toHaveCount(0);
    await page.goto("/admin/products/history?product=apple-airpods-max&revision=1");
    await expect(
      page.getByRole("region", { name: "Catalog change history" }).getByRole("alert"),
    ).toHaveText("Catalog change history is not available to this account.");
    await expect(page.getByRole("list", { name: "Catalog changes" })).toHaveCount(0);
  }
});

test("Owner selects and orders homepage collections without changing category routes", async ({
  page,
  request,
  baseURL,
  browser,
}) => {
  const guest = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const store = await guest.newPage();
    const titles = store.locator("#collection h3");
    await store.goto("/");
    await expect(titles).toHaveText(["Headphones", "Earbuds", "Smartphones", "Speakers"]);
    const session = await request.get("http://127.0.0.1:3132/test/session/owner");
    await page
      .context()
      .addCookies([
        { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
      ]);
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/admin/products");
    await page.getByRole("link", { name: "Featured collections" }).click({ timeout: 5000 });
    const panel = page.getByRole("region", { name: "Featured collections" });
    const first = panel.getByLabel("Position 1");
    await expect(first).toHaveValue("headphones");
    await first.selectOption("speakers");
    await expect(panel.getByLabel("Position 4")).toHaveValue("headphones");
    await panel.getByLabel("Position 2").selectOption("headphones");
    await panel.getByLabel("Position 3").selectOption("");
    await panel.getByLabel("Position 4").selectOption("");
    await panel.getByLabel("Position 4").focus();
    await page.keyboard.press("Tab");
    const save = panel.getByRole("button", { name: "Save featured collections" });
    await expect(save).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("status")).toHaveText("Featured collections saved.");
    expect(
      (await new AxeBuilder({ page }).include(".featured-collections-form").analyze()).violations,
    ).toEqual([]);
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.reload();
    await expect(first).toHaveValue("speakers");
    await expect(panel.getByLabel("Position 2")).toHaveValue("headphones");
    await store.reload();
    await expect(titles).toHaveText(["Speakers", "Headphones"]);
    await store.goto("/collections/earbuds");
    await expect(store.locator('[data-product-card="apple-airpods-pro-2nd-gen"]')).toBeVisible();
    await store.goto("/products/apple-airpods-pro-2nd-gen");
    await expect(store.getByRole("heading", { level: 1, name: /AirPods Pro/ })).toBeVisible();

    await page.goto("/admin/products");
    await page.getByRole("button", { name: "Hide product", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restore product", exact: true })).toBeVisible();
    await store.goto("/");
    await expect(titles).toHaveText(["Speakers", "Headphones"]);
    await expect(
      store.locator("#collection").getByText("Apple AirPods Max", { exact: true }),
    ).toHaveCount(0);
    await store.goto("/collections/headphones");
    await expect(store.locator('[data-product-card="apple-airpods-max"]')).toHaveCount(0);
    await expect(store.locator('[data-product-card="bose-quietcomfort-25"]')).toBeVisible();
    expect((await store.goto("/products/apple-airpods-max"))?.status()).toBe(404);

    await page.getByLabel("Product", { exact: true }).selectOption("bose-quietcomfort-25");
    await page.getByRole("button", { name: "Hide product", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restore product", exact: true })).toBeVisible();
    await store.goto("/");
    await expect(titles).toHaveText(["Speakers"]);
    expect((await store.goto("/collections/headphones"))?.status()).toBe(200);
    await expect(store.locator("[data-product-card]")).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test("arrowing through featured choices publishes only the final swap", async ({
  page,
  request,
  baseURL,
  browser,
}) => {
  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/admin/products");
  await page.bringToFront();
  await page.getByRole("link", { name: "Featured collections" }).press("Enter");
  const panel = page.getByRole("region", { name: "Featured collections" });
  const first = panel.getByLabel("Position 1");
  await expect(first).toHaveValue("headphones");
  await first.focus();
  await expect(first).toBeFocused();
  for (const choice of ["earbuds", "smartphones", "speakers"]) {
    await page.keyboard.press("ArrowDown");
    await expect(first).toHaveValue(choice);
  }
  for (let position = 2; position <= 4; position++) {
    await page.keyboard.press("Tab");
    await expect(panel.getByLabel(`Position ${position}`)).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("button", { name: "Save featured collections" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Featured collections saved.");

  const guest = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const store = await guest.newPage();
    await store.goto("/");
    await expect(store.locator("#collection h3")).toHaveText([
      "Speakers",
      "Earbuds",
      "Smartphones",
      "Headphones",
    ]);
  } finally {
    await guest.close();
  }
});

test("repeated nonempty featured collection saves keep the editor and homepage unchanged", async ({
  page,
  request,
  baseURL,
  browser,
}) => {
  const path = "/admin/products/featured-collections";
  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  await page.goto("/admin/products");
  await page.getByRole("link", { name: "Featured collections" }).click();
  const panel = page.getByRole("region", { name: "Featured collections" });
  const save = panel.getByRole("button", { name: "Save featured collections" });
  const form = panel.locator("form");
  const expected = ["headphones", "earbuds", "smartphones", "speakers"];
  const documentMarker = await page.evaluateHandle(() => document);
  for (let submission = 0; submission < 2; submission++) {
    const response = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === path && response.request().method() === "POST",
    );
    await save.press("Enter");
    expect((await response).ok()).toBe(true);
    await expect(panel.getByRole("status")).toHaveText("Featured collections are unchanged.");
    await expect(save).toBeEnabled();
    await expect(save).toBeFocused();
    expect(await page.evaluate((original) => document === original, documentMarker)).toBe(true);
    await expect
      .poll(() =>
        form.evaluate((form) => new FormData(form as HTMLFormElement).getAll("collection")),
      )
      .toEqual(expected);
  }
  await documentMarker.dispose();

  const guest = await browser.newContext({ baseURL, javaScriptEnabled: false });
  try {
    const store = await guest.newPage();
    await store.goto("/");
    await expect(store.locator("#collection h3")).toHaveText([
      "Headphones",
      "Earbuds",
      "Smartphones",
      "Speakers",
    ]);
  } finally {
    await guest.close();
  }
});

for (const reducedMotion of ["reduce", "no-preference"] as const) {
  test(`featured collection Save keeps keyboard focus (${reducedMotion})`, async ({
    page,
    request,
    baseURL,
  }) => {
    const session = await request.get("http://127.0.0.1:3132/test/session/owner");
    await page
      .context()
      .addCookies([
        { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
      ]);
    await page.setViewportSize({ width: 320, height: 720 });
    await page.emulateMedia({ reducedMotion });
    await page.goto("/admin/products/featured-collections");
    await page.bringToFront();
    const panel = page.getByRole("region", { name: "Featured collections" });
    const save = panel.getByRole("button", { name: "Save featured collections" });
    await panel.getByLabel("Position 1").selectOption("speakers");
    await expect(panel.getByLabel("Position 4")).toHaveValue("headphones");
    await panel.getByLabel("Position 4").focus();
    await page.keyboard.press("Tab");
    await expect(save).toBeFocused();

    const { promise: allowPost, resolve: releasePost } = Promise.withResolvers<void>();
    let posts = 0;
    await page.route("**/admin/products/featured-collections", async (route) => {
      if (route.request().method() === "POST") {
        posts++;
        await allowPost;
      }
      await route.continue();
    });
    const status = panel.getByRole("status");
    try {
      await page.keyboard.press("Enter");
      await expect(status).toHaveText("Saving featured collections…");
      await expect(save).toBeDisabled();
      await expect(save).toBeFocused();
      await page.keyboard.press("Enter");
    } finally {
      releasePost();
    }
    await expect(status).toHaveText("Featured collections saved.");
    await expect(save).toBeFocused();
    await expect(save).toBeEnabled();
    expect(
      await panel
        .locator("form")
        .evaluate((form) => new FormData(form as HTMLFormElement).getAll("collection")),
    ).toEqual(["speakers", "earbuds", "smartphones", "headphones"]);
    expect(posts).toBe(1);
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("link", { name: "Back to products" })).toBeFocused();
  });
}

test("featured collection settings stay private to Owners with verified MFA", async ({
  page,
  request,
  baseURL,
}) => {
  const path = "/admin/products/featured-collections";
  await page.goto(path);
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fproducts%2Ffeatured-collections$/);
  for (const role of ["admin", "customer", "owner-aal1", "owner"]) {
    const session = await request.get(`http://127.0.0.1:3132/test/session/${role}`);
    await page
      .context()
      .addCookies([
        { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
      ]);
    const response = await page.goto(path);
    const control = page.getByLabel("Position 1");
    if (role === "owner") {
      await expect(control).toBeVisible();
      expect(response?.headers()["cache-control"]).toContain("no-store");
      await expect(page.locator("meta[name=robots]")).toHaveAttribute(
        "content",
        "noindex, nofollow",
      );
    } else {
      if (role === "owner-aal1") await expect(page).toHaveURL(/\/account\/security$/);
      else
        await expect(
          page.getByRole("region", { name: "Featured collections" }).getByRole("alert"),
        ).toHaveText("Featured collection settings are not available to this account.");
      await expect(control).toHaveCount(0);
    }
  }
});

test("featured collection saves refresh the revision and reject a stale tab", async ({
  page,
  request,
  baseURL,
}) => {
  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  const stale = await page.context().newPage();
  const path = "/admin/products/featured-collections";
  await stale.goto(path);
  const staleFirst = stale.getByLabel("Position 1");
  await expect(staleFirst).toHaveValue("headphones");
  await page.goto(path);
  const first = page.getByLabel("Position 1");
  const save = (tab: Page) => tab.getByRole("button", { name: "Save featured collections" });
  const status = (tab: Page) => tab.locator(".featured-collections-form").getByRole("status");
  await first.selectOption("speakers");
  await save(page).click();
  await expect(status(page)).toHaveText("Featured collections saved.");
  await staleFirst.selectOption("smartphones");
  await save(stale).click();
  await expect(status(stale)).toHaveText(/changed in another session/);
  await expect(save(stale)).toBeDisabled();
  await stale.reload();
  await expect(staleFirst).toHaveValue("speakers");
  await page.bringToFront();
  const revision = page.locator('.featured-collections-form input[name="revision"]');
  const beforeEmptySave = await revision.inputValue();
  for (let position = 1; position <= 4; position++) {
    await page.getByLabel(`Position ${position}`).selectOption("");
  }
  await save(page).click();
  // The previous write already displayed "saved". Wait for this write's refreshed revision.
  await expect(revision).not.toHaveValue(beforeEmptySave);
  await expect(save(page)).toBeEnabled();
  await save(page).click();
  await expect(status(page)).toHaveText("Featured collections are unchanged.");
  const home = await request.get("/");
  expect(home.ok()).toBe(true);
  const html = await home.text();
  expect(html).not.toContain('<article class="collection-card');
  expect(html).toContain("Browse the catalog");
  await stale.close();
});

test("featured collection outage does not expose fallback cards or block catalog browsing", async ({
  page,
  request,
  baseURL,
}) => {
  expect((await request.post("http://127.0.0.1:3132/test/featured/off")).ok()).toBe(true);
  await page.goto("/");
  await expect(page.locator("#collection .collection-card")).toHaveCount(0);
  await page.locator("#collection").getByRole("link", { name: "Browse the catalog" }).click();
  await expect(page).toHaveURL(/\/shop$/);
  await expect(page.locator("[data-product-card]")).toHaveCount(products.length);

  const session = await request.get("http://127.0.0.1:3132/test/session/owner");
  await page
    .context()
    .addCookies([
      { name: "shopthie-auth", value: await session.text(), url: baseURL!, httpOnly: true },
    ]);
  await page.goto("/admin/products/featured-collections");
  const panel = page.getByRole("region", { name: "Featured collections" });
  await expect(panel.getByRole("alert")).toHaveText(
    "Featured collection settings are temporarily unavailable.",
  );
  await expect(panel.getByLabel("Position 1")).toHaveCount(0);
});
