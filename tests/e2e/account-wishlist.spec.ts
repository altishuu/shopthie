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
  await expect(page.getByLabel("Guest saves to import")).toHaveText(/AirPods Max/);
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

test("store hearts use the customer book, not guest storage, across reload and accounts", async ({
  page,
  baseURL,
}) => {
  await signIn(page, "customer", baseURL!);
  await page.goto("/shop");
  const save = page.getByRole("button", { name: "Save AirPods Max", exact: true });
  const remove = page.getByRole("button", { name: "Remove AirPods Max from wishlist" });
  await expect(save).toBeEnabled();
  await save.press("Enter");
  await expect(remove).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
  await page.reload();
  await expect(remove).toBeVisible();
  await page.goto(path);
  await expect(saved(page).getByText("AirPods Max")).toBeVisible();
  await signIn(page, "wishlist-other", baseURL!);
  await page.goto("/wishlist");
  await expect(page.getByText("Keep something in mind.")).toBeVisible();
  await expect(remove).toHaveCount(0);
  await signIn(page, "customer-new-session", baseURL!);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(remove).toBeVisible();
  await remove.press("Enter");
  await expect(page.getByRole("heading", { name: "Your wishlist." })).toBeFocused();
  await page.reload();
  await expect(page.getByText("Keep something in mind.")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
});

test("two shopper sessions never replay a conflicting heart or fall back to the guest list", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.addInitScript(([key, state]) => localStorage.setItem(key, state), [key, state]);
  await signIn(page, "customer", baseURL!);
  await page.goto("/shop");
  const heart = page.getByRole("button", { name: "Save AirPods Max", exact: true });
  await expect(heart).toBeEnabled();
  const device = await browser.newContext({ baseURL });
  try {
    const second = await device.newPage();
    await signIn(second, "customer-new-session", baseURL!);
    await second.goto(path);
    await second.getByLabel("Product to save").selectOption("google-pixel-8");
    await second.getByRole("button", { name: "Save to account" }).click();
    await expect(saved(second).getByText("Pixel 8")).toBeVisible();
    await heart.click();
    await expect(page.getByText(/changed elsewhere/)).toBeVisible();
    await expect(heart).toBeEnabled();
    await expect(page.getByRole("button", { name: "Remove Pixel 8 from wishlist" })).toBeVisible();
    expect((await (await page.request.get(`${path}/state`)).json()).snapshot.ids).toEqual([
      "google-pixel-8",
    ]);
    await signIn(page, "wishlist-other", baseURL!);
    await heart.click();
    await expect(page.getByText(/Your session changed/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove Pixel 8 from wishlist" })).toHaveCount(0);
    expect((await (await page.request.get(`${path}/state`)).json()).snapshot.ids).toEqual([]);
    expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(state);
  } finally {
    await device.close();
  }
});

test("a store route change cannot reuse another shopper’s hearts, and outages never edit guest saves", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await signIn(page, "customer", baseURL!);
  await page.goto("/shop");
  await page.getByRole("button", { name: "Save AirPods Max", exact: true }).click();
  const remove = page.getByRole("button", { name: "Remove AirPods Max from wishlist" });
  await expect(remove).toBeVisible();
  await signIn(page, "wishlist-other", baseURL!);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByRole("link", { name: "Wishlist" })
    .click();
  await expect(page.getByText("Keep something in mind.")).toBeVisible();
  await expect(remove).toHaveCount(0);
  await page.route("**/account/wishlist/state", (route) => route.abort());
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(/Account saves are unavailable/)).toBeVisible();
  await page.unroute("**/account/wishlist/state");
  await signIn(page, "customer", baseURL!);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(remove).toBeVisible();
  const cleared = await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    return !document.querySelector('[aria-label="Remove AirPods Max from wishlist"]');
  });
  expect(cleared).toBe(true);
  await page.context().clearCookies();
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await expect(page.getByText("Keep something in mind.")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
});

test("a guest crossing into a signed-in route waits for identity before enabling hearts", async ({
  page,
  baseURL,
}) => {
  await page.goto("/shop");
  await expect(page.getByRole("button", { name: "Save AirPods Max", exact: true })).toBeEnabled();
  await signIn(page, "customer", baseURL!);
  const held = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  await page.route(
    "**/account/wishlist/state",
    async (route) => {
      started.resolve();
      await held.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await page.getByRole("link", { name: "View AirPods Max", exact: true }).click();
    await started.promise;
    const heart = page
      .getByRole("main")
      .getByRole("button", { name: "Save AirPods Max", exact: true });
    await expect(heart).toBeDisabled({ timeout: 3000 });
  } finally {
    held.resolve();
  }
  await page
    .getByRole("main")
    .getByRole("button", { name: "Save AirPods Max", exact: true })
    .click();
  await expect(page.getByText("Saved to your account.", { exact: true })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBeNull();
});

test("a shopper awaiting MFA gets a verification path, not browser hearts", async ({
  page,
  baseURL,
}) => {
  await signIn(page, "pending-shopper", baseURL!);
  await page.addInitScript(([key, state]) => localStorage.setItem(key, state), [key, state]);
  await page.goto("/wishlist");
  await expect(page.getByRole("button", { name: /Remove AirPods Max/ })).toHaveCount(0);
  const response = await page.request.get(`${path}/state`);
  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({ status: "mfa_required" });
  await page.getByRole("link", { name: "Verify to use saved items" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Account security." })).toBeVisible();
  await expect(page.getByText("Verify this session")).toBeVisible();
  await expect(page.getByRole("button", { name: "Verify authenticator" })).toBeVisible();
  await expect(page.locator('a[href="/account/wishlist"]')).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe(state);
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
