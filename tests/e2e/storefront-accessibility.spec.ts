import { expect, test, type Locator, type Page } from "@playwright/test";

async function expectBagControlsFit(surface: Locator) {
  const line = surface.getByRole("article", { name: /AirPods Max/ });
  const quantity = line.getByRole("spinbutton");
  const increase = line.getByRole("button", { name: /Increase quantity/ });
  const remove = line.getByRole("button", { name: /Remove .* from bag/ });
  await expect(quantity).toHaveValue("1");
  await increase.scrollIntoViewIfNeeded();
  const row = (await line.boundingBox())!;
  const plus = (await increase.boundingBox())!;
  const trash = (await remove.boundingBox())!;
  expect(plus.x + plus.width, "quantity control fits inside the item row").toBeLessThanOrEqual(
    row.x + row.width,
  );
  expect(
    plus.x + plus.width <= trash.x ||
      trash.x + trash.width <= plus.x ||
      plus.y + plus.height <= trash.y ||
      trash.y + trash.height <= plus.y,
    "increase and remove targets do not overlap",
  ).toBe(true);
  await expect(increase).toBeInViewport({ ratio: 1 });
  await increase.click();
  await expect(quantity).toHaveValue("2");
}

async function openPixel(page: Page) {
  await page.goto("/products/google-pixel-8");
  await expect(page.getByRole("button", { name: "Add to bag", exact: true })).toBeEnabled();
}

for (const width of [320, 390, 1440]) {
  test.describe(`${width}px storefront`, () => {
    test.beforeEach(async ({ page }, info) => {
      test.skip(info.project.name !== (width === 1440 ? "desktop" : "mobile"));
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
      await page.emulateMedia({ reducedMotion: "reduce" });
    });

    test("search keeps keyboard focus after submitting a changed query", async ({ page }) => {
      await page.goto("/shop");
      const search = page.getByRole("searchbox", { name: "Search products" });
      await search.fill("Bose");
      await search.press("Enter");
      await expect(page).toHaveURL(/q=Bose/);
      await expect(page.locator(".result-count")).toHaveText("1 product for “Bose”");
      await expect(page.locator("[data-product-card]")).toHaveCount(1);
      await expect(search).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Search", exact: true })).toBeFocused();
    });

    for (const query of ["Bose", "no-such-demo-product"]) {
      test(`clearing ${query} returns focus to the category controls`, async ({ page }) => {
        await page.goto(`/shop?q=${query}`);
        const search = page.getByRole("searchbox", { name: "Search products" });
        await expect(search).toHaveValue(query);
        const clear = page.getByRole("button", { name: "Clear filters", exact: true });
        await expect(clear).toBeEnabled();
        await clear.press("Enter");
        await expect(clear).toHaveCount(0);
        await expect(search).toHaveValue("");
        await expect(page.locator("[data-product-card]")).toHaveCount(7);
        const all = page.getByRole("button", { name: "All products", exact: true });
        await expect(all).toHaveAttribute("aria-pressed", "true");
        await expect(all).toBeFocused();
      });
    }

    test("product quantity step keeps keyboard focus when it reaches the minimum", async ({
      page,
    }) => {
      await openPixel(page);
      const quantity = page.getByRole("spinbutton", { name: "Quantity", exact: true });
      const decrease = page.getByRole("button", { name: "Decrease quantity", exact: true });
      await quantity.fill("2");
      await decrease.press("Space");
      await expect(quantity).toHaveValue("1");
      await expect(decrease).toBeDisabled();
      await expect(decrease).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(quantity).toHaveValue("1");
      await page.keyboard.press("Tab");
      await expect(quantity).toBeFocused();
    });

    test("bag quantity step keeps keyboard focus when it reaches the maximum", async ({ page }) => {
      await openPixel(page);
      await page.getByRole("spinbutton", { name: "Quantity", exact: true }).fill("4");
      await page.getByRole("button", { name: "Add to bag", exact: true }).press("Enter");
      const bag = page.getByRole("dialog", { name: "Your bag" });
      const quantity = bag.getByRole("spinbutton");
      const increase = bag.getByRole("button", { name: /Increase quantity/ });
      await expect(increase).toBeEnabled();
      await increase.press("Space");
      await expect(quantity).toHaveValue("5");
      await expect(increase).toBeDisabled();
      await expect(increase).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(quantity).toHaveValue("5");
      await page.keyboard.press("Tab");
      await expect(bag.getByRole("button", { name: /Remove .* from bag/ })).toBeFocused();
    });

    for (const surface of ["drawer", "page"]) {
      test(`populated bag ${surface} leaves room for its quantity and remove controls`, async ({
        page,
      }) => {
        await page.goto("/products/apple-airpods-max");
        const add = page.getByRole("button", { name: "Add to bag", exact: true });
        await expect(add).toBeEnabled();
        await add.press("Enter");
        const bag = page.getByRole("dialog", { name: "Your bag" });
        if (surface === "page") await bag.getByRole("link", { name: "View your bag" }).click();
        await expectBagControlsFit(surface === "drawer" ? bag : page.getByRole("main"));
      });
    }

    test("closing the bag after a quick-view add returns to the quick-view trigger", async ({
      page,
    }) => {
      await page.goto("/shop");
      const trigger = page.getByRole("button", { name: "Quick view AirPods Max" });
      await expect(trigger).toBeEnabled();
      await trigger.press("Enter");
      const quick = page.getByRole("dialog", { name: "Quick view" });
      const add = quick.getByRole("button", { name: "Add to bag", exact: true });
      await expect(add).toBeEnabled();
      await add.press("Enter");
      const bag = page.getByRole("dialog", { name: "Your bag" });
      await expect(bag.getByRole("spinbutton")).toHaveValue("1");
      await page.keyboard.press("Escape");
      await expect(bag).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });
  });
}
