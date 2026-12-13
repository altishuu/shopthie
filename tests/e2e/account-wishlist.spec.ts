import { expect, test, type Page } from "@playwright/test";

const enabled = process.env.SHOPTHIE_WISHLIST_BROWSER_TEST === "1";
test.skip(!enabled, "isolated wishlist fixture only");
test.use({ screenshot: "off", trace: "off", video: "off" });
const provider = "http://127.0.0.1:3132";
const path = "/account/wishlist";
const key = "shopthie-commerce-v1";
const first = "apple-airpods-max";
const state = JSON.stringify({
  version: 1,
  cart: [{ productId: first, variantId: "apple-airpods-max-photographed", quantity: 1 }],
  wishlist: [first, first],
});

async function signIn(page: Page, role: string, baseURL: string) {
  const cookie = await page.request.get(`${provider}/test/session/${role}`);
  const value = await cookie.text();
  expect(value).toMatch(/^base64-/);
  await page.context().addCookies([{ name: "shopthie-auth", value, url: baseURL, httpOnly: true }]);
}
const saved = (page: Page) => page.getByRole("list", { name: "Saved to your account" });
const merge = (page: Page) => page.getByRole("button", { name: "Import browser wishlist" });
const refresh = (page: Page) => page.getByRole("button", { name: "Refresh account wishlist" });

test.beforeEach(async ({ request }) => {
  expect((await request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
});

test("guest browsing stays local; explicit import copies only once and does not resurrect a removal", async ({
  page,
  browser,
  baseURL,
}) => {
  const guestRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(path)) guestRequests.push(request.url());
  });
  await page.goto("/wishlist");
  await page.evaluate(([key, state]) => localStorage.setItem(key, state), [key, state]);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Remove AirPods Max from wishlist" }),
  ).toBeVisible();
  expect(guestRequests).toEqual([]);
  await page.getByRole("link", { name: "Account wishlist" }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Fwishlist$/);
  await expect(page.getByRole("heading", { name: "Welcome back.", level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Account sections" })).toHaveCount(0);
  await expect(merge(page)).toHaveCount(0);
  const guestState = await page.request.get(`${path}/state`);
  expect(guestState.status()).toBe(401);
  expect(await guestState.json()).toEqual({ status: "guest" });

  await signIn(page, "customer", baseURL!);
  await page.goto(path);
  await expect(page.getByText("Nothing saved to this account yet.")).toBeVisible();
  await merge(page).click();
  await expect(saved(page).getByRole("listitem")).toHaveCount(1);
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toEqual(state);

  const device = await browser.newContext({ baseURL });
  try {
    const second = await device.newPage();
    await signIn(second, "customer-new-session", baseURL!);
    await second.goto(path);
    await expect(saved(second).getByText("AirPods Max", { exact: true })).toBeVisible();
    expect(await second.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
    await second.getByRole("button", { name: "Remove AirPods Max from account wishlist" }).click();
    await expect(second.getByText("Nothing saved to this account yet.")).toBeVisible();
  } finally {
    await device.close();
  }

  await page.reload();
  await merge(page).click();
  await expect(page.getByText("Nothing new to import.")).toBeVisible();
  await expect(saved(page)).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toEqual(state);
  await page.getByLabel("Product to save").selectOption(first);
  await page.getByRole("button", { name: "Save to account" }).click();
  await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Product to save")).toHaveValue("");
  await page.goto("/wishlist");
  await expect(
    page.getByRole("button", { name: "Remove AirPods Max from wishlist" }),
  ).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toEqual(state);
});

test("cookie switches reject stale intents and refocus cannot display the old account", async ({
  page,
  baseURL,
}) => {
  await signIn(page, "customer", baseURL!);
  await page.goto(path);
  await page.getByLabel("Product to save").selectOption(first);
  await page.getByRole("button", { name: "Save to account" }).click();
  await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
  const accountResponse = await page.request.get(`${path}/state`);
  expect(accountResponse.headers()["cache-control"]).toContain("no-store");
  expect(accountResponse.headers()["x-robots-tag"]).toContain("noindex");

  await signIn(page, "wishlist-other", baseURL!);
  await page.getByRole("button", { name: "Remove AirPods Max from account wishlist" }).click();
  await expect(
    page.getByText("Your session changed. Review this wishlist before trying again."),
  ).toBeVisible();
  await expect(page.getByText("Nothing saved to this account yet.")).toBeVisible();
  await expect(saved(page)).toHaveCount(0);

  await signIn(page, "customer-new-session", baseURL!);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
  await page.context().clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByRole("link", { name: "Sign in to see your account wishlist" }),
  ).toBeVisible();
  await expect(saved(page)).toHaveCount(0);
});

test("pagehide drops the private DOM before a document can be restored", async ({
  page,
  baseURL,
}) => {
  await signIn(page, "customer", baseURL!);
  await page.goto(path);
  await page.getByLabel("Product to save").selectOption(first);
  await page.getByRole("button", { name: "Save to account" }).click();
  await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
  const cleared = await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    return document.querySelector('[aria-label="Saved to your account"]') === null;
  });
  expect(cleared).toBe(true);
  await page.context().clearCookies();
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await expect(
    page.getByRole("link", { name: "Sign in to see your account wishlist" }),
  ).toBeVisible();
  await expect(saved(page)).toHaveCount(0);
});

test("hidden IDs are neither imported nor returned; stored hidden items reappear only on restoration", async ({
  page,
  baseURL,
}) => {
  await page.addInitScript(([key, state]) => localStorage.setItem(key, state), [key, state]);
  await signIn(page, "customer", baseURL!);
  await page.goto(path);
  await expect(merge(page)).toBeEnabled();
  expect((await page.request.post(`${provider}/test/wishlist/visibility/hide`)).ok()).toBe(true);
  await merge(page).click();
  await expect(page.getByText("Nothing new to import.")).toBeVisible();
  await expect(merge(page)).toBeDisabled();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toEqual(state);
  expect((await page.request.post(`${provider}/test/wishlist/visibility/restore`)).ok()).toBe(true);
  await refresh(page).click();
  await merge(page).click();
  await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
  const documentRoot = await page.locator("html").elementHandle();
  expect((await page.request.post(`${provider}/test/wishlist/visibility/hide`)).ok()).toBe(true);
  await refresh(page).click();
  await expect(page.getByText("Nothing saved to this account yet.")).toBeVisible();
  expect((await (await page.request.get(`${path}/state`)).json()).snapshot.ids).toEqual([]);
  await expect(page.getByRole("option", { name: "AirPods Max", exact: true })).toHaveCount(0);
  expect((await page.request.post(`${provider}/test/wishlist/visibility/restore`)).ok()).toBe(true);
  await refresh(page).click();
  await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
  expect(await documentRoot?.evaluate((root) => root === document.documentElement)).toBe(true);

  expect((await page.request.post(`${provider}/test/wishlist/visibility/hide`)).ok()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Nothing saved to this account yet.")).toBeVisible();
  await expect(page.getByRole("option", { name: "AirPods Max", exact: true })).toHaveCount(0);
});

test.describe("desktop account wishlist", () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 900 } });

  test("Refresh makes a restored browser-only save importable without a reload", async ({
    page,
    baseURL,
  }) => {
    await page.addInitScript(([key, state]) => localStorage.setItem(key, state), [key, state]);
    await signIn(page, "customer", baseURL!);
    expect((await page.request.post(`${provider}/test/wishlist/visibility/hide`)).ok()).toBe(true);
    await page.goto(path);
    await expect(page.getByText("Nothing saved to this account yet.")).toBeVisible();
    const option = page.getByRole("option", { name: "AirPods Max", exact: true });
    await expect(option).toHaveCount(0);
    await expect(merge(page)).toBeDisabled();
    const documentRoot = await page.locator("html").elementHandle();

    expect((await page.request.post(`${provider}/test/wishlist/visibility/restore`)).ok()).toBe(
      true,
    );
    await refresh(page).click();
    await expect(option).toHaveCount(1);
    await expect(merge(page)).toBeEnabled();
    await expect(saved(page)).toHaveCount(0);
    await merge(page).click();
    await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
    expect(await documentRoot?.evaluate((root) => root === document.documentElement)).toBe(true);
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toEqual(state);
  });

  test("Refresh retains keyboard focus while clearing the prior account", async ({
    page,
    baseURL,
  }) => {
    await signIn(page, "customer", baseURL!);
    await page.goto(path);
    await page.getByLabel("Product to save").selectOption(first);
    await page.getByRole("button", { name: "Save to account" }).click();
    await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
    await expect(refresh(page)).toBeEnabled();

    await signIn(page, "wishlist-other", baseURL!);
    const { promise: release, resolve: releaseRequest } = Promise.withResolvers<void>();
    await page.route(
      `${baseURL}${path}/state`,
      async (route) => {
        await release;
        await route.continue();
      },
      { times: 1 },
    );
    await refresh(page).focus();
    await expect(refresh(page)).toBeFocused();
    try {
      await page.keyboard.press("Enter");
      await expect(refresh(page)).toBeDisabled();
      await expect(refresh(page)).toBeFocused();
      await expect(page.locator('[aria-label="Saved to your account"]')).toHaveCount(0);
    } finally {
      releaseRequest();
    }
    await expect(page.getByText("Nothing saved to this account yet.")).toBeVisible();
    await expect(page.locator('[aria-label="Saved to your account"]')).toHaveCount(0);
    await expect(refresh(page)).toBeEnabled();
    await expect(refresh(page)).toBeFocused();
  });
});

test("Refresh drops stale catalog controls during an outage and can retry", async ({
  page,
  baseURL,
}) => {
  await signIn(page, "customer", baseURL!);
  await page.goto(path);
  await page.getByLabel("Product to save").selectOption(first);
  await page.getByRole("button", { name: "Save to account" }).click();
  await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();

  expect((await page.request.post(`${provider}/test/public/off`)).ok()).toBe(true);
  await refresh(page).click();
  await expect(
    page.getByText("The catalog is temporarily unavailable.", { exact: true }),
  ).toBeVisible();
  await expect(saved(page)).toHaveCount(0);
  await expect(page.getByLabel("Product to save")).toHaveCount(0);
  await expect(merge(page)).toHaveCount(0);

  expect((await page.request.post(`${provider}/test/public/on`)).ok()).toBe(true);
  await refresh(page).click();
  await expect(saved(page).getByText("AirPods Max", { exact: true })).toBeVisible();
});
