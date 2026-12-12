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
  await expect(page).toHaveURL(productUrl);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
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
