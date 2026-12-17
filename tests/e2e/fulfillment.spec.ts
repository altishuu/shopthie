import { expect, test, type Page } from "@playwright/test";

test.skip(process.env.SHOPTHIE_ORDERS_BROWSER_TEST !== "1", "Local fulfillment fixture only");
test.use({ trace: "off", video: "off", screenshot: "off" });

const provider = "http://127.0.0.1:3132";

async function signIn(page: Page, baseURL: string, role = "owner") {
  const response = await page.request.get(`${provider}/test/session/${role}`);
  const value = await response.text();
  expect(response.ok() && value.startsWith("base64-")).toBe(true);
  await page.context().addCookies([{ name: "shopthie-auth", value, url: baseURL, httpOnly: true }]);
}

test.beforeEach(async ({ request }) => {
  expect((await request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
});
async function prepareCheckout(page: Page, baseURL: string) {
  await signIn(page, baseURL, "customer");
  await page.goto("/products/google-pixel-8");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  await expect(page.getByRole("button", { name: "Add to bag" })).toBeEnabled();
  await page.getByRole("button", { name: "Add to bag" }).press("Enter");
  await page.getByRole("dialog").getByRole("link", { name: "Continue to checkout" }).press("Enter");
  await expect(page.getByRole("radio", { name: /Test Buyer/ })).toBeEnabled();
  // The storefront moves focus to main when the checkout entrance finishes.
  await expect(page.locator("html")).toHaveAttribute("data-route-state", "idle");
  await page.getByRole("radio", { name: /Test Buyer/ }).press("Space");
  await page.getByRole("checkbox", { name: /pay on delivery/i }).press("Space");
  await expect(page.getByRole("button", { name: "Place order" })).toBeEnabled();
}
async function place(page: Page, baseURL: string) {
  await prepareCheckout(page, baseURL);
  await page.getByRole("button", { name: "Place order" }).press("Enter");
  await expect(page.getByText("Order placed. Pay on delivery.")).toBeFocused();
  await expect.poll(() => bag(page)).toEqual({ version: 1, cart: [], wishlist: [] });
}

const steps = [
  ["processing", "Processing", "Start processing", "Order is processing. Pay on delivery."],
  ["packed", "Packed", "Mark packed", "Order packed. Pay on delivery."],
  [
    "out_for_delivery",
    "Out for delivery",
    "Send out for delivery",
    "Order out for delivery. Pay on delivery.",
  ],
  [
    "delivered",
    "Delivered",
    "Record pay-on-delivery collection",
    "Order delivered. Payment collected on delivery.",
  ],
  [
    "returned",
    "Returned",
    "Record return and refund",
    "Order returned. Refund recorded; no online transfer was made.",
  ],
] as const;

const bag = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("shopthie-commerce-v1")!));

async function placeWithHeldRead(page: Page, afterCommit: () => Promise<void>) {
  // Delay the read itself, not a response containing an already stale status.
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(
    "**/checkout/state",
    async (route) => {
      expect(route.request().method()).toBe("GET");
      held.resolve();
      await release.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await page.getByRole("button", { name: "Place order" }).press("Enter");
    await held.promise;
    expect((await bag(page)).checkoutKey).toBeTruthy();
    await afterCommit();
  } finally {
    release.resolve();
  }
  await expect(page.locator(".order-note")).toBeFocused();
}

async function advance(owner: Page, baseURL: string, status: string) {
  await signIn(owner, baseURL);
  await owner.goto("/admin/orders");
  await expect(owner.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  const task = owner.getByRole("article");
  await task.getByRole("button", { name: "Claim task" }).press("Enter");
  for (const [next, label, action] of steps) {
    await task.getByRole("button", { name: action }).press("Enter");
    await expect(task).toContainText(`Customer status: ${label}`);
    if (next === status) return;
  }
  throw Error(`Unknown fulfillment step: ${status}`);
}

for (const [index, [status, label, , message]] of steps.entries()) {
  test(`held checkout read: ${status} settles the matching bag`, async ({
    page,
    browser,
    baseURL,
  }) => {
    // Seed 233: only the ordered line may disappear, even with retained unavailable options.
    let seed = 233 + index;
    const retained = Array.from({ length: index }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return { productId: `hidden-${seed}`, variantId: "standard", quantity: 1 + (seed % 5) };
    });
    await page.addInitScript((cart) => {
      if (!localStorage.getItem("shopthie-commerce-v1"))
        localStorage.setItem(
          "shopthie-commerce-v1",
          JSON.stringify({ version: 1, cart, wishlist: [] }),
        );
    }, retained);
    await prepareCheckout(page, baseURL!);
    expect((await bag(page)).cart).toHaveLength(retained.length + 1);
    const owner = await browser.newPage({ baseURL });
    try {
      await placeWithHeldRead(page, () => advance(owner, baseURL!, status));
      const state = await (await page.request.get("/checkout/state")).json();
      expect(state.snapshot.orders).toMatchObject([{ status, totalMinor: 54900 }]);
      await expect(page.locator(".order-history summary")).toContainText(`${label} ·`);
      await expect(page.locator(".order-note")).toHaveText(message);
      await expect.poll(() => bag(page)).toEqual({ version: 1, cart: retained, wishlist: [] });
    } finally {
      await owner.close();
    }
  });
}

test("held checkout read: actual cancellation preserves the bag", async ({
  page,
  browser,
  baseURL,
}) => {
  await prepareCheckout(page, baseURL!);
  const original = (await bag(page)).cart;
  const other = await browser.newPage({ baseURL });
  try {
    await placeWithHeldRead(page, async () => {
      await signIn(other, baseURL!, "customer");
      await other.goto("/checkout");
      await other.locator(".order-history summary").press("Enter");
      await other.getByRole("button", { name: "Cancel order" }).press("Enter");
      await other.getByRole("button", { name: "Confirm cancellation" }).press("Enter");
      await expect(other.locator(".order-history summary")).toContainText("Cancelled");
    });
    await expect(page.locator(".order-note")).toHaveText("Order cancelled. Nothing is due.");
    await expect(page.locator(".order-history summary")).toContainText("Cancelled");
    expect((await bag(page)).cart).toEqual(original);
  } finally {
    await other.close();
  }
});

test("held checkout read: processing never settles a newer bag edit", async ({
  page,
  browser,
  baseURL,
}) => {
  await prepareCheckout(page, baseURL!);
  const editor = await page.context().newPage();
  const owner = await browser.newPage({ baseURL });
  try {
    // A sibling tab still has both units available when the order is submitted.
    await editor.goto("/products/google-pixel-8");
    await expect(editor.getByRole("button", { name: "Add to bag" })).toBeEnabled();
    await placeWithHeldRead(page, async () => {
      await advance(owner, baseURL!, "processing");
      await editor.getByRole("button", { name: "Add to bag" }).press("Enter");
      await expect.poll(() => bag(page)).toMatchObject({ cart: [{ quantity: 2 }] });
      expect((await bag(page)).checkoutKey).toBeUndefined();
    });
    await expect(page.locator(".order-note")).toHaveText("Order is processing. Pay on delivery.");
    await page.reload();
    await expect(page.locator(".order-history summary")).toContainText("Processing");
    expect((await bag(page)).cart).toMatchObject([{ quantity: 2 }]);
  } finally {
    await editor.close();
    await owner.close();
  }
});

for (const [width, height] of [
  [1280, 820],
  [320, 740],
] as const) {
  test(`Owner fulfillment queue is usable at ${width}px with reduced motion`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page, baseURL!);
    await page.goto("/admin/orders");
    await expect(
      page.getByRole("heading", { name: "Order fulfillment", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Admin tasks" }).getByRole("link", {
        name: "Order fulfillment",
        exact: true,
      }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: "Persisted operations report" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Order queue" })).toBeVisible();
    await expect(page.getByText("No order tasks.")).toBeVisible();
    await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
  test(`populated queue to detail and keyboard delivery at ${width}px`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: width === 320 ? "reduce" : "no-preference" });
    await place(page, baseURL!);
    await signIn(page, baseURL!);
    await page.goto("/admin/orders");
    await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
    await page.getByRole("link", { name: "Open", exact: true }).press("Enter");
    await expect(page.getByRole("heading", { name: "Order detail", exact: true })).toBeVisible();
    await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
    const task = page.getByRole("article");
    const button = (name: string) => task.getByRole("button", { name, exact: true });
    await button("Claim task").focus();
    for (const action of ["Claim task", ...steps.map((step) => step[2])]) {
      await expect(button(action)).toBeFocused();
      await expect(button(action)).toBeEnabled();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.keyboard.press("Enter");
    }
    await expect(task.getByRole("link", { name: "Returned" })).toBeFocused();
    await expect(task).toContainText("Test Buyer, 12 Test Lane, Test City, California, 90001, US");
    await task.locator("summary").press("Enter");
    await expect(
      task.getByRole("listitem").filter({ hasText: "Refund recorded (no transfer)" }),
    ).toContainText("$549.00");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await signIn(page, baseURL!, "customer");
    await page.goto("/checkout");
    await expect(
      page.getByRole("region", { name: "Order history" }).locator("summary"),
    ).toContainText("Returned");
  });
}

test("Owner assignment and recovery hide retained Admin details without a session change", async ({
  browser,
  page,
  baseURL,
}) => {
  await place(page, baseURL!);
  await signIn(page, baseURL!);
  await page.goto("/admin/staff/work");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await page.getByLabel("Exact username").fill("Fixture_Target");
  await page.getByLabel("Lookup reason").selectOption("staff_assignment");
  await page.getByRole("button", { name: "Review assignments" }).press("Enter");
  await page.getByLabel("Confirm: Grant Order fulfillment").check();
  await page.getByRole("button", { name: "Grant Order fulfillment", exact: true }).press("Enter");
  await expect(page.getByText("Assignment updated and audited.")).toBeVisible();
  await page.goto("/admin/orders");
  const link = page.getByRole("link", { name: "Open", exact: true });
  await expect(link).toBeVisible();
  const detail = await link.getAttribute("href");
  const admin = await browser.newPage({ baseURL });
  try {
    await signIn(admin, baseURL!, "admin");
    await admin.goto("/admin/orders");
    await expect(admin.getByText("No order tasks.")).toBeVisible();
    await expect(admin.getByRole("main")).not.toContainText("Test Buyer");
    await admin.goto(detail!);
    await expect(admin.getByText(/not assigned to this account/)).toBeVisible();
    await page.bringToFront();
    await page.getByLabel("Exact Admin username").fill("Fixture_Target");
    await page.getByRole("button", { name: "Assign to Admin" }).press("Enter");
    const reclaim = page.getByRole("button", { name: "Reclaim task" });
    await expect(reclaim).toBeVisible();
    await admin.bringToFront();
    await admin.reload();
    await expect(admin.getByRole("article")).toContainText("Test Buyer");
    await expect(admin.getByRole("button", { name: "Assign to Admin" })).toHaveCount(0);
    await admin.getByRole("button", { name: "Start processing" }).press("Enter");
    await expect(admin.getByRole("button", { name: "Mark packed" })).toBeVisible();
    await page.bringToFront();
    await page.goto("/admin/orders");
    await expect(page.getByRole("article")).toContainText("Processing");
    await reclaim.press("Enter");
    await expect(page.getByRole("button", { name: "Mark packed" })).toBeVisible();
    await admin.bringToFront();
    await admin.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(admin.getByText(/not assigned to this account/)).toBeVisible();
    await expect(admin.getByRole("main")).not.toContainText("Test Buyer");
  } finally {
    await admin.close();
  }
});
