import { expect, test } from "@playwright/test";

const provider = "http://127.0.0.1:3132";
const admin = "/admin/products/drafts";
const slug = "fixture-pocket-speaker";
const name = "Fixture Pocket Speaker";
const productUrl = `/products/${slug}`;
test.skip(process.env.SHOPTHIE_CATALOG_BROWSER_TEST !== "1", "managed catalog fixture config only");

test.beforeEach(async ({ request }) => {
  expect((await request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
});

test("draft commerce fields reject rather than truncate oversized input (seed 424242)", async ({
  page,
  request,
  baseURL,
}) => {
  const cookie = await (await request.get(`${provider}/test/session/owner`)).text();
  await page
    .context()
    .addCookies([{ name: "shopthie-auth", value: cookie, url: baseURL!, httpOnly: true }]);
  await page.goto(admin);
  await page.getByLabel("Product URL slug").fill(slug);
  let seed = 424242;
  const next = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0);
  for (const [label, generate] of [
    ["Display price (USD)", () => `${10000 + (next() % 90000)}.${100 + (next() % 900)}`],
    ["Demo quantity limit", () => `${10 + (next() % 50)}`],
  ] as const) {
    const field = page.getByLabel(label);
    await field.focus();
    for (let i = 0; i < 8; i++) {
      const input = generate();
      await field.press("ControlOrMeta+a");
      await page.keyboard.insertText(input);
      await expect(field).toHaveValue(input, { timeout: 1500 });
      await expect(field).toHaveAttribute("aria-invalid", "true");
    }
    await page.getByRole("button", { name: "Save and preview draft" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Check the slug" })).toBeVisible();
    await field.fill("");
  }
  await page.reload();
  await expect(page.getByText("No saved drafts.")).toBeVisible();
});

test("Owner saves, resumes and previews a private draft before publishing a usable product", async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const cookie = await (await request.get(`${provider}/test/session/owner`)).text();
  await page
    .context()
    .addCookies([{ name: "shopthie-auth", value: cookie, url: baseURL!, httpOnly: true }]);
  const guest = await browser.newContext({ baseURL });
  const store = await guest.newPage();
  await store.goto("/about");
  const originalDocument = await store.evaluateHandle(() => document);
  await page.bringToFront();
  await page.goto("/admin/products");
  await page.getByRole("link", { name: "Product drafts" }).click();
  await page.getByLabel("Product URL slug").fill(slug);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save and preview draft" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish product" })).toHaveCount(0);
  await expect(page.getByText("Complete these fields before publishing:")).toBeVisible();
  await expect(page.getByRole("img", { name: "No product photograph available" })).toBeVisible();
  expect((await guest.request.get(productUrl)).status()).toBe(404);
  expect(await (await guest.request.get("/shop")).text()).not.toContain(name);
  const privateUrl = new URL(page.url()).pathname + new URL(page.url()).search;
  const privateResponse = await page.request.get(privateUrl);
  expect(privateResponse.headers()["cache-control"]).toContain("no-store");
  expect(await privateResponse.text()).toContain(name);
  expect(await (await guest.request.get(privateUrl)).text()).not.toContain(name);
  await page.goto(admin);
  await page.getByRole("link", { name }).click();
  await page.getByRole("link", { name: "Edit draft" }).click();
  expect(
    await page.getByLabel("Category").evaluate((node) => node.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(44);
  await page.getByLabel("Brand").fill("Fixture Audio");
  await page.getByLabel("Category").selectOption("speakers");
  await page.getByLabel("Description").fill("A synthetic product for local browser verification.");
  await page.getByLabel("Display price (USD)").fill("13.999");
  await page.getByLabel("Demo quantity limit").fill("2");
  await page.getByRole("button", { name: "Save and preview draft" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Check the slug" })).toBeVisible();
  await expect(page.getByLabel("Display price (USD)")).toHaveValue("13.999");
  await page.getByLabel("Display price (USD)").fill("13.99");
  await page.getByRole("button", { name: "Save and preview draft" }).click();
  await expect(page.getByRole("button", { name: "Publish product" })).toBeEnabled();
  await expect(page.getByRole("region", { name, exact: true }).getByText("$13.99")).toBeVisible();
  expect((await guest.request.get(productUrl)).status()).toBe(404);

  const secondOwner = await page.context().newPage();
  await secondOwner.goto(`${admin}?draft=${slug}`);
  await secondOwner.getByLabel("Brand").fill("Fixture Audio Edit");
  await secondOwner.getByRole("button", { name: "Save and preview draft" }).click();
  await expect(
    secondOwner
      .getByRole("region", { name, exact: true })
      .getByText("Fixture Audio Edit", { exact: true }),
  ).toBeVisible();
  await secondOwner.close();
  await page.bringToFront();
  await page.getByRole("button", { name: "Publish product" }).press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "This draft changed" })).toBeVisible();
  expect((await guest.request.get(productUrl)).status()).toBe(404);
  await page.reload();
  await expect(
    page
      .getByRole("region", { name, exact: true })
      .getByText("Fixture Audio Edit", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Publish product" }).press("Enter");
  await expect(page).toHaveURL("/admin/products");
  await expect(page.getByRole("option", { name: `${name} (${slug})`, exact: true })).toHaveCount(1);
  const guestHtml = await guest.request.get(productUrl);
  expect(guestHtml.status()).toBe(200);
  expect(await guestHtml.text()).toContain(name);
  expect(await (await guest.request.get("/collections/speakers")).text()).toContain(name);
  await store.bringToFront();
  await store
    .getByRole("navigation", { name: "Footer navigation" })
    .getByRole("link", { name: "Shop", exact: true })
    .click();
  expect(await store.evaluate((initial) => initial === document, originalDocument)).toBe(true);
  await store.getByRole("link", { name, exact: true }).click();
  await expect(store.getByRole("img", { name: "No product photograph available" })).toBeVisible();
  await expect(store.getByRole("link", { name: "Photograph credits" })).toHaveCount(0);
  await expect(store.getByLabel("Product option")).toHaveValue("standard");
  await store.getByRole("button", { name: `Save ${name}` }).click();
  await expect(store.getByRole("button", { name: `Remove ${name} from wishlist` })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await store.getByRole("button", { name: "Add to bag" }).click();
  await store.goto("/cart");
  await expect(store.getByRole("link", { name, exact: true })).toBeVisible();
  await expect(store.getByText("$13.99").first()).toBeVisible();
  await store.goto("/wishlist");
  await expect(store.getByRole("link", { name, exact: true })).toBeVisible();
  await page.bringToFront();
  await page.goto("/admin/products/history");
  await expect(
    page
      .getByRole("list", { name: "Catalog changes" })
      .getByText("Product published", { exact: true }),
  ).toBeVisible();
  await page.goto(admin);
  await expect(
    page.getByRole("region", { name: "Product drafts", exact: true }).getByText("No saved drafts."),
  ).toBeVisible();
  await guest.close();
});

for (const brand of ["All", "all"]) {
  test(`a published brand spelled ${brand} is distinct from the brand reset`, async ({
    page,
    baseURL,
    request,
  }) => {
    const cookie = await (await request.get(`${provider}/test/session/owner`)).text();
    await page
      .context()
      .addCookies([{ name: "shopthie-auth", value: cookie, url: baseURL!, httpOnly: true }]);
    await page.goto(admin);
    await page.getByLabel("Product URL slug").fill(slug);
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByLabel("Brand").fill(brand);
    await page.getByLabel("Category").selectOption("speakers");
    await page.getByLabel("Description").fill("A synthetic speaker for brand filter verification.");
    await page.getByLabel("Display price (USD)").fill("13.99");
    await page.getByLabel("Demo quantity limit").fill("2");
    await page.getByRole("button", { name: "Save and preview draft" }).click();
    await page.getByRole("button", { name: "Publish product" }).click();
    await expect(page).toHaveURL("/admin/products");
    await expect(page.getByRole("option", { name: `${name} (${slug})`, exact: true })).toHaveCount(
      1,
    );
    // Browse as a guest; the signed-in Owner stays in the operations workspace.
    await page.context().clearCookies();

    const filter = page.getByRole("combobox", { name: "Filter by brand" });
    const selectedBrand = filter.locator("option:checked");
    const cards = page.locator("[data-product-card]");
    await page.goto("/shop");
    await expect(filter).toBeEnabled();
    await expect(selectedBrand).toHaveText("All brands");
    await expect(cards).toHaveCount(8);
    await filter.selectOption({ label: "Bose" });
    await expect(page).toHaveURL(/\?brand=Bose$/);
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute("data-product-card", "bose-quietcomfort-25");
    await filter.selectOption({ label: brand });
    await expect(page).toHaveURL(`/shop?brand=${brand}`);
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute("data-product-card", slug);

    await page.goto("/shop?brand=ALL");
    await expect(selectedBrand).toHaveText(brand);
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toHaveAttribute("data-product-card", slug);
    await filter.selectOption({ label: "All brands" });
    await expect(page).toHaveURL("/shop");
    await expect(selectedBrand).toHaveText("All brands");
    await expect(cards).toHaveCount(8);
  });
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`same-path draft screens preserve keyboard focus at 320px (${reducedMotion})`, async ({
    page,
    baseURL,
    request,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ reducedMotion });
    const cookie = await (await request.get(`${provider}/test/session/owner`)).text();
    await page
      .context()
      .addCookies([{ name: "shopthie-auth", value: cookie, url: baseURL!, httpOnly: true }]);
    await page.goto("/admin/products");
    await page.getByRole("link", { name: "Product drafts" }).press("Enter");
    const main = page.getByRole("main");
    await expect(main).toBeFocused();
    await expect(main.getByRole("heading", { name: "Saved drafts" })).toBeVisible();
    const documentBefore = await page.evaluateHandle(() => document);
    const slugField = main.getByLabel("Product URL slug");
    const preview = main.getByRole("heading", { name, exact: true });
    const edit = main.getByRole("link", { name: "Edit draft" });
    const savedDraft = main.getByRole("link", { name, exact: true });

    await slugField.fill(slug);
    await main.getByLabel("Name", { exact: true }).fill(name);
    await main.getByRole("button", { name: "Save and preview draft" }).press("Enter");
    await expect(preview).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(edit).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(main.getByRole("heading", { name: "Edit draft" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(slugField).toBeFocused();

    await main.getByRole("link", { name: "All drafts" }).press("Enter");
    await expect(main.getByRole("heading", { name: "Saved drafts" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(savedDraft).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(preview).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(edit).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(main.getByRole("link", { name: "All drafts" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(main.getByRole("heading", { name: "Saved drafts" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(savedDraft).toBeFocused();
    expect(await page.evaluate((initial) => initial === document, documentBefore)).toBe(true);
  });
}

test("non-Owners cannot open the private draft tool", async ({ page, baseURL, request }) => {
  const cookie = await (await request.get(`${provider}/test/session/admin`)).text();
  await page
    .context()
    .addCookies([{ name: "shopthie-auth", value: cookie, url: baseURL!, httpOnly: true }]);
  await page.goto(`${admin}?draft=${slug}&view=preview`);
  await expect(
    page.getByRole("alert").filter({ hasText: "not available to this account" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish product" })).toHaveCount(0);
});
