import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

const maxCard = '[data-product-card="apple-airpods-max"]';
const proCard = '[data-product-card="apple-airpods-pro-2nd-gen"]';

test("price, brand, search and sort survive reload and browser history", async ({ page }) => {
  await page.goto("/shop?q=airpods&sort=price-desc&brand=aPpLe&source=fixture");
  const brand = page.getByLabel("Filter by brand");
  const max = page.getByLabel("Maximum price (USD)");
  const apply = page.getByRole("button", { name: "Apply price filter" });
  const cards = page.locator("[data-product-card]");
  await expect(brand).toHaveValue("Apple");
  await expect(cards.first()).toHaveAttribute("data-product-card", "apple-airpods-max");
  await max.fill("199.00");
  await expect(cards).toHaveCount(2);
  await apply.click();
  await expect(page).toHaveURL(/maxPrice=199.00/);
  await expect(page.locator(proCard)).toBeVisible();
  await expect(page.locator(maxCard)).toHaveCount(0);
  await expect(apply).toBeFocused();
  await expect(page.getByLabel("Sort products")).toHaveValue("price-desc");
  await expect(page.getByRole("searchbox")).toHaveValue("airpods");
  expect(new URL(page.url()).searchParams.get("source")).toBe("fixture");
  await page.reload();
  await expect(max).toHaveValue("199.00");
  await expect(cards).toHaveCount(1);

  await brand.selectOption("Bose");
  await expect(page.getByRole("heading", { name: "Nothing here. Yet." })).toBeVisible();
  await page.goBack();
  await expect(brand).toHaveValue("Apple");
  await expect(page.locator(proCard)).toBeVisible();
  await page.goBack();
  await expect(max).toHaveValue("");
  await expect(cards).toHaveCount(2);
  await page.goForward();
  await expect(max).toHaveValue("199.00");
  await expect(cards).toHaveCount(1);
});

test("a price draft survives sorting and is applied alongside the other filters", async ({
  page,
}) => {
  await page.goto("/shop?q=airpods&brand=Apple");
  const max = page.getByLabel("Maximum price (USD)");
  const cards = page.locator("[data-product-card]");
  await max.fill("199.00");
  await page.getByLabel("Sort products").selectOption("name");
  await expect(page).toHaveURL(/sort=name/);
  await expect(max).toHaveValue("199.00");
  expect(new URL(page.url()).searchParams.has("maxPrice")).toBe(false);
  await expect(cards).toHaveCount(2);

  await page.getByRole("button", { name: "Apply price filter" }).click();
  await expect(page).toHaveURL(/maxPrice=199\.00/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    q: "airpods",
    brand: "Apple",
    sort: "name",
    maxPrice: "199.00",
  });
  await expect(cards).toHaveCount(1);
  await expect(page.locator(proCard)).toBeVisible();
});

for (const first of ["sort", "price"] as const) {
  test(`a pending ${first} navigation pauses other filter commits without losing the draft`, async ({
    page,
  }) => {
    await page.goto("/shop?q=airpods&brand=Apple");
    const catalog = page.locator(".catalog-results");
    const sort = page.getByLabel("Sort products");
    const max = page.getByLabel("Maximum price (USD)");
    const apply = page.getByRole("button", { name: "Apply price filter" });
    const cards = page.locator("[data-product-card]");
    const heldParam = first === "sort" ? "sort" : "maxPrice";
    const otherParam = first === "sort" ? "maxPrice" : "sort";
    const heldValue = first === "sort" ? "name" : "199";
    const { promise: requestHeld, resolve: markHeld } = Promise.withResolvers<void>();
    const { promise: release, resolve: releaseRequest } = Promise.withResolvers<void>();

    await page.route(/\/shop\?/, async (route) => {
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      if (
        pathname === "/shop" &&
        request.headers().rsc === "1" &&
        searchParams.get(heldParam) === heldValue &&
        !searchParams.has(otherParam)
      ) {
        markHeld();
        await release;
      }
      await route.continue();
    });

    await max.fill("199");
    let commitsPaused: boolean[];
    try {
      if (first === "sort") await sort.selectOption("name");
      else await apply.click();
      await requestHeld;
      await expect(catalog).toHaveAttribute("aria-busy", "true");
      commitsPaused = await Promise.all(
        [
          sort,
          apply,
          page.getByLabel("Filter by brand"),
          page.getByRole("button", { name: "Search", exact: true }),
          page.getByRole("button", { name: "Clear filters" }),
          page.getByRole("button", { name: "All products" }),
        ].map((control) => control.isDisabled()),
      );
      // Bypass Playwright's disabled checks to exercise the event guards too.
      if (first === "sort") {
        await apply.evaluate((button) => (button as HTMLButtonElement).form!.requestSubmit());
      } else {
        await sort.evaluate((select) => {
          (select as HTMLSelectElement).value = "name";
          select.dispatchEvent(new Event("change", { bubbles: true }));
        });
      }
      await expect(max).toHaveJSProperty("readOnly", true);
      await expect(max).toHaveValue("199");
    } finally {
      releaseRequest();
    }

    await expect(catalog).toHaveAttribute("aria-busy", "false");
    await expect(sort).toBeEnabled();
    await expect(apply).toBeEnabled();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: "airpods",
      brand: "Apple",
      [heldParam]: heldValue,
    });
    expect(commitsPaused).toEqual([true, true, true, true, true, true]);
    await expect(sort).toHaveValue(first === "sort" ? "name" : "featured");
    await expect(max).toHaveValue("199");
    await expect(cards).toHaveCount(first === "sort" ? 2 : 1);
    if (first === "price") await expect(apply).toBeFocused();

    if (first === "sort") await apply.click();
    else await sort.selectOption("name");
    await expect(page.locator(proCard)).toBeVisible();
    await expect(catalog).toHaveAttribute("aria-busy", "false");
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
      q: "airpods",
      brand: "Apple",
      sort: "name",
      maxPrice: "199",
    });
    await expect(sort).toHaveValue("name");
    await expect(max).toHaveValue("199");
    await expect(cards).toHaveCount(1);
  });
}

test("held desktop keyboard sort announces pending work and clears it after rapid repeats", async ({
  page,
}) => {
  await page.goto("/shop?q=airpods&brand=Apple");
  const catalog = page.locator(".catalog-results");
  const sort = page.getByLabel("Sort products");
  const status = page.getByRole("status", { name: "Catalog update status" });
  const { promise: requestHeld, resolve: markHeld } = Promise.withResolvers<void>();
  const { promise: release, resolve: releaseRequest } = Promise.withResolvers<void>();

  await page.route(/\/shop\?/, async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (
      pathname === "/shop" &&
      request.headers().rsc === "1" &&
      searchParams.get("sort") === "name" &&
      !searchParams.has("maxPrice")
    ) {
      markHeld();
      await release;
    }
    await route.continue();
  });

  try {
    await sort.focus();
    await sort.press("End");
    await requestHeld;
    await expect(catalog).toHaveAttribute("aria-busy", "true");
    await expect(status).toHaveText("Updating catalog…");
    await expect(status).toHaveAttribute("aria-live", "polite");
    const preview = page.getByRole("button", { name: "Preview Apple AirPods Max" });
    await expect(preview).toBeDisabled();
    await expect(preview.locator("img")).toHaveCSS("opacity", "0");
    await preview.evaluate((button) => (button as HTMLButtonElement).click());
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator('.catalog-toolbar [role="status"][aria-live="polite"]')).toHaveCount(
      1,
    );
    await expect(
      await status.evaluate((element) => element.closest('[aria-busy="true"]')),
    ).toBeNull();
    await sort.evaluate((select) => {
      select.dispatchEvent(new Event("change", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  } finally {
    releaseRequest();
  }

  await expect(catalog).toHaveAttribute("aria-busy", "false");
  await expect(status).toHaveText("Catalog updated — result count: 2 items for “airpods”");
  await expect(sort).toHaveValue("name");
  await expect(sort).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Preview Apple AirPods Max" }).locator("img"),
  ).toHaveCSS("opacity", "1");
});

test("320px touch price apply announces pending work and leaves no stale status", async ({
  page,
  hasTouch,
}) => {
  test.skip(!hasTouch, "requires a touch-capable browser");
  await page.setViewportSize({ width: 320, height: 830 });
  await page.goto("/shop?q=airpods&brand=Apple");
  const catalog = page.locator(".catalog-results");
  const max = page.getByLabel("Maximum price (USD)");
  const apply = page.getByRole("button", { name: "Apply price filter" });
  const status = page.getByRole("status", { name: "Catalog update status" });
  const controls = page.locator(
    ".catalog-controls select, .catalog-price-filter input, .catalog-price-filter button",
  );
  const { promise: requestHeld, resolve: markHeld } = Promise.withResolvers<void>();
  const { promise: release, resolve: releaseRequest } = Promise.withResolvers<void>();

  await page.route(/\/shop\?/, async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (
      pathname === "/shop" &&
      request.headers().rsc === "1" &&
      searchParams.get("maxPrice") === "199" &&
      !searchParams.has("sort")
    ) {
      markHeld();
      await release;
    }
    await route.continue();
  });

  try {
    const beforeBounds = await controls.evaluateAll((elements) =>
      elements.map((element) => {
        const { top, left, width, height } = element.getBoundingClientRect();
        const scrollY = window.scrollY;
        return { top: top + scrollY, left, width, height };
      }),
    );
    await max.fill("199");
    await apply.tap();
    await requestHeld;
    await expect(catalog).toHaveAttribute("aria-busy", "true");
    await expect(status).toHaveText("Updating catalog…");
    await expect(
      await status.evaluate((element) => element.closest('[aria-busy="true"]')),
    ).toBeNull();
    await expect(page.locator('.catalog-toolbar [role="status"][aria-live="polite"]')).toHaveCount(
      1,
    );
    await expect
      .poll(() =>
        controls.evaluateAll((elements) =>
          elements.map((element) => {
            const { top, left, width, height } = element.getBoundingClientRect();
            const scrollY = window.scrollY;
            return { top: top + scrollY, left, width, height };
          }),
        ),
      )
      .toEqual(beforeBounds);
    await apply.evaluate((button) => (button as HTMLButtonElement).form!.requestSubmit());
  } finally {
    releaseRequest();
  }

  await expect(catalog).toHaveAttribute("aria-busy", "false");
  await expect(status).toHaveText("Catalog updated — result count: 1 item for “airpods”");
  await expect(page).toHaveURL(/maxPrice=199/);
  await expect(max).toHaveValue("199");
});

test("a collection price draft survives changing brand at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 830 });
  await page.goto("/collections/headphones?minPrice=100");
  const max = page.getByLabel("Maximum price (USD)");
  const cards = page.locator("[data-product-card]");
  await max.fill("150");
  await page.getByLabel("Filter by brand").selectOption("Bose");
  await expect(page).toHaveURL(/brand=Bose/);
  await expect(max).toHaveValue("150");
  expect(new URL(page.url()).searchParams.has("maxPrice")).toBe(false);
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAttribute("data-product-card", "bose-quietcomfort-25");

  await page.getByRole("button", { name: "Apply price filter" }).click();
  await expect(page).toHaveURL(/maxPrice=150/);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
    minPrice: "100",
    brand: "Bose",
    maxPrice: "150",
  });
  await expect(cards).toHaveCount(0);
});

test("clear and browser history discard an unapplied price even without a URL price", async ({
  page,
}) => {
  await page.goto("/shop?q=airpods");
  const max = page.getByLabel("Maximum price (USD)");
  await max.fill("199");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/shop$/);
  await expect(max).toHaveValue("");

  await max.fill("150");
  await page.goBack();
  await expect(page).toHaveURL(/\?q=airpods$/);
  await expect(max).toHaveValue("");
  await max.fill("200");
  await page.goForward();
  await expect(page).toHaveURL(/\/shop$/);
  await expect(max).toHaveValue("");
});

test("invalid price input does not navigate; shared invalid bounds can be cleared on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 830 });
  await page.goto("/collections/headphones?brand=Bose&sort=name&minPrice=1e2&maxPrice=100");
  const min = page.getByLabel("Minimum price (USD)");
  const max = page.getByLabel("Maximum price (USD)");
  const apply = page.getByRole("button", { name: "Apply price filter" });
  const cards = page.locator("[data-product-card]");
  const priceError = page.getByRole("form", { name: "Filter by price" }).getByRole("alert");
  await expect(priceError).toContainText("Price filter not applied");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAttribute("data-product-card", "bose-quietcomfort-25");

  for (const control of [
    min,
    max,
    apply,
    page.getByLabel("Filter by brand"),
    page.getByLabel("Sort products"),
  ]) {
    const box = (await control.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  const invalidURL = page.url();
  await min.fill("200");
  await max.fill("140");
  await max.press("Enter");
  await expect(priceError).toContainText("Minimum price must not exceed maximum price");
  await expect(page).toHaveURL(invalidURL);
  await expect(cards).toHaveCount(1);

  await min.fill("");
  await apply.click();
  await expect(page).toHaveURL(/maxPrice=140/);
  await expect(page.getByText("0 products in the edit")).toBeVisible();
  const clear = page.getByRole("button", { name: "Clear filters" });
  await clear.press("Enter");
  await expect(page).toHaveURL(/\/collections\/headphones\?category=all$/);
  await expect(page.getByRole("button", { name: "All products" })).toBeFocused();
  await expect(cards).toHaveCount(7);
  expect((await new AxeBuilder({ page }).include(".catalog").analyze()).violations).toEqual([]);
});

test("an unavailable brand can be reset without dropping price or sort", async ({ page }) => {
  await page.goto("/shop?brand=unknown&sort=price-asc&minPrice=149&maxPrice=159");
  const brand = page.getByRole("combobox", { name: "Filter by brand" });
  await expect(brand.locator("option:checked")).toHaveText("Unavailable brand");
  await expect(page.locator("[data-product-card]")).toHaveCount(0);
  await brand.selectOption({ label: "All brands" });
  const cards = page.locator("[data-product-card]");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toHaveAttribute("data-product-card", "sonos-play-1");
  await expect(cards.last()).toHaveAttribute("data-product-card", "bose-quietcomfort-25");
  expect(new URL(page.url()).searchParams.has("brand")).toBe(false);
});
