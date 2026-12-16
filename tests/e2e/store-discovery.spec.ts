import { expect, test } from "@playwright/test";

test("menu morphs in place and returns focus on same-page selection or Escape", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/shop");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  const toggle = page.getByRole("button", { name: "Open navigation" });
  const nav = page.getByRole("navigation", { name: "Mobile navigation" });
  const glyph = await toggle.locator(":scope > *").elementHandle();
  const bar = toggle.locator(".menu-bar").first();
  await toggle.press("Enter");
  await expect(nav).toBeVisible();
  expect(
    await toggle.evaluate((button, original) => button.firstElementChild === original, glyph),
  ).toBe(true);
  await expect(bar).not.toHaveCSS("transform", "none");
  await page.keyboard.press("Tab");
  await expect(nav.getByRole("link", { name: "Shop", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(nav).toBeHidden();
  await expect(toggle).toBeFocused();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await toggle.press("Space");
  await expect(nav).toBeVisible();
  await expect(bar).not.toHaveCSS("transition-property", "transform");
  expect(await nav.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(bar).toHaveCSS("transform", "none");
});

test("history and breakpoint changes never strand menu focus (seed 0x23ee)", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 660 });
  await page.goto("/shop");
  await page.getByRole("button", { name: "Smartphones", exact: true }).click();
  await expect(page).toHaveURL(/category=smartphones/);
  const toggle = page.getByRole("button", { name: "Open navigation" });
  const nav = page.getByRole("navigation", { name: "Mobile navigation" });
  await toggle.press("Enter");
  await page.keyboard.press("Tab");
  await expect(nav.getByRole("link", { name: "Shop", exact: true })).toBeFocused();
  await page.goBack();
  await expect(nav).toBeHidden();
  await expect(toggle).toBeFocused();

  let seed = 0x23ee;
  for (const name of ["Shop", "Audio", "Our perspective", "Wishlist", "Account"]) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    await page.setViewportSize({ width: 320 + (seed % 441), height: 660 });
    await toggle.press("Enter");
    await nav.getByRole("link", { name, exact: true }).focus();
    await page.setViewportSize({ width: 761 + (seed % 640), height: 660 });
    await expect(nav).toBeHidden();
    await expect(page.getByRole("banner").getByRole("link", { name, exact: true })).toBeFocused();
  }
});

test("gallery thumbnails retain their reserved slots after images decode", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/products/apple-airpods-max");
  const thumbs = page.locator(".gallery-thumbnails img");
  await expect(thumbs).toHaveCount(2);
  for (const thumb of await thumbs.all()) {
    await thumb.scrollIntoViewIfNeeded();
    await thumb.evaluate((image: HTMLImageElement) => image.decode());
    const { width, height } = (await thumb.boundingBox())!;
    expect({ width, height }).toEqual({ width: 90, height: 70 });
  }
});

test("overlapping previews follow filtered products and return focus after quick view", async ({
  page,
  hasTouch,
}) => {
  if (hasTouch) await page.setViewportSize({ width: 320, height: 680 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/shop?category=smartphones&source=edit");
  const previews = page.getByRole("group", { name: "Preview products" });
  const choices = previews.getByRole("button");
  await expect(choices).toHaveCount(2);
  const pixel = previews.getByRole("button", { name: "Preview Google Pixel 8" });
  await expect(pixel).toBeEnabled();
  const [first, second] = await choices.evaluateAll((buttons) =>
    buttons.map((button) => ({
      target: button.getBoundingClientRect().toJSON(),
      image: button.querySelector("img")!.getBoundingClientRect().toJSON(),
    })),
  );
  expect(first.image.right).toBeGreaterThan(second.image.left);
  expect(first.target.right).toBeLessThanOrEqual(second.target.left);
  for (const { target } of [first, second]) {
    expect(target.width).toBeGreaterThanOrEqual(44);
    expect(target.height).toBeGreaterThanOrEqual(44);
  }
  if (hasTouch) await pixel.tap();
  else await pixel.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Quick view" });
  await expect(dialog.getByRole("heading", { name: "Pixel 8" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pixel).toBeFocused();
  await expect(page).toHaveURL("/shop?category=smartphones&source=edit");
  await page.getByRole("button", { name: "All products" }).click();
  const search = page.getByRole("searchbox");
  for (const query of ["audio", "laptops", "computers", "phones"]) {
    await search.fill(query);
    await search.press("Enter");
    await expect(page).toHaveURL(new RegExp(`source=edit&q=${query}$`));
    await expect(search).toBeFocused();
    const cards = page.locator("[data-product-card]");
    await expect(cards).toHaveCount(query === "audio" ? 5 : query === "phones" ? 2 : 0);
    const names = await cards.locator("h2").allTextContents();
    await expect(choices).toHaveCount(Math.min(4, names.length));
    for (const [index, name] of names.slice(0, 4).entries()) {
      expect(await choices.nth(index).getAttribute("aria-label")).toContain(name);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width,
    );
  }
  await page.goBack();
  await expect(search).toHaveValue("computers");
  await expect(previews).toHaveCount(0);
  await page.goForward();
  await expect(pixel).toBeEnabled();
});

let previewSeed = 0x23ef;
for (const query of ["audio", "computers", "pixel"]) {
  previewSeed = (Math.imul(previewSeed, 1664525) + 1013904223) >>> 0;
  const height = 560 + (previewSeed % 120);
  test(`preview focus follows history back to ${query} (seed 0x23ef)`, async ({
    page,
    hasTouch,
  }) => {
    await page.setViewportSize({ width: hasTouch ? 320 : 1440, height });
    await page.emulateMedia({ reducedMotion: hasTouch ? "reduce" : "no-preference" });
    await page.goto(`/shop?q=${query}`);
    await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
    const search = page.getByRole("searchbox");
    const pixel = page.getByRole("button", { name: "Preview Google Pixel 8" });
    await expect(search).toHaveValue(query);
    await search.fill("phones");
    await search.press("Enter");
    await expect(page).toHaveURL("/shop?q=phones");
    await expect(pixel).toBeEnabled();
    await expect(search).toBeFocused();
    for (let tab = 0; tab < 12 && !(await pixel.evaluate((el) => el.matches(":focus"))); tab++) {
      await page.keyboard.press("Tab");
    }
    await expect(pixel).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Quick view" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pixel).toBeFocused();
    await page.goBack();
    await expect(search).toHaveValue(query);
    const count = page.locator(".result-count");
    await expect(count).toContainText(`for “${query}”`);
    const target = query === "pixel" ? pixel : count;
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    await page.keyboard.press("Tab");
    const brand = page.getByRole("combobox", { name: "Filter by brand" });
    const next =
      query === "audio"
        ? page.getByRole("group", { name: "Preview products" }).getByRole("button").first()
        : brand;
    await expect(next).toBeFocused();
    await brand.focus();
    await page.goForward();
    await expect(search).toHaveValue("phones");
    await expect(brand).toBeFocused();
    await page.goBack();
    await expect(search).toHaveValue(query);
    await expect(brand).toBeFocused();
  });
}

test("media stacks leave targets fixed and action sheen is fine-pointer only", async ({
  page,
  hasTouch,
}) => {
  await page.goto("/shop?q=pixel");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  const search = page.getByRole("button", { name: "Search", exact: true });
  const sheen = () => search.evaluate((el) => getComputedStyle(el).backgroundImage);
  await search.hover();
  expect((await sheen()).includes("gradient")).toBe(!hasTouch);
  if (!hasTouch) {
    await expect(search).toHaveCSS("transition-property", "background-position");
    await expect(search).toHaveCSS("background-position-x", /^0(px|%)$/);
  }
  const stage = page.locator(".product-card-visual");
  await expect(stage).not.toHaveCSS("box-shadow", "none");
  const quick = page.getByRole("button", { name: "Quick view Pixel 8" });
  await quick.scrollIntoViewIfNeeded();
  const box = await quick.boundingBox();
  await quick.hover();
  expect(await quick.boundingBox()).toEqual(box);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await search.hover();
  expect(await sheen()).toBe("none");
  await quick.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Quick view" });
  await expect(dialog.locator(".gallery-stage")).not.toHaveCSS("box-shadow", "none");
  await dialog.getByRole("button", { name: "Add to bag" }).click();
  await expect(
    page.getByRole("dialog", { name: "Your bag" }).locator(".cart-line-image"),
  ).not.toHaveCSS("box-shadow", "none");
});

for (const [route, message] of [
  ["/cart", "Restoring your saved bag…"],
  ["/wishlist", "Restoring your wishlist…"],
]) {
  test(`${route} skeleton lasts only until saved state is restored`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { promise, resolve } = Promise.withResolvers<void>();
    await page.route("**/_next/static/**/*.js", async (route) => {
      await promise;
      await route.continue();
    });
    const status = page.getByRole("status").filter({ hasText: message });
    try {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      await expect(status).toBeVisible();
      expect(
        await status.evaluate((el) => getComputedStyle(el, "::after").backgroundImage),
      ).not.toBe("none");
      expect(await status.evaluate((el) => el.getAnimations({ subtree: true }))).toHaveLength(0);
    } finally {
      resolve();
    }
    await expect(status).toHaveCount(0);
    await expect(page.locator(".empty-state")).toBeVisible();
  });
}
