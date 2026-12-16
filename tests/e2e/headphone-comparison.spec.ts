import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const pair = "/compare?first=apple-airpods-max&second=bose-quietcomfort-25";

async function openReadyShop(page: Page) {
  await page.goto("/shop");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
}

test.use({ reducedMotion: "reduce" });

test.describe("with normal motion", () => {
  test.use({ reducedMotion: "no-preference" });

  test("keyboard arrival completes the comparison transition and focuses main", async ({
    page,
  }) => {
    await openReadyShop(page);
    const routeStates = await page.evaluateHandle(() => {
      const states: (string | null)[] = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) states.push(record.oldValue);
      });
      observer.observe(document.documentElement, {
        attributeFilter: ["data-route-state"],
        attributeOldValue: true,
      });
      return states;
    });

    await page.getByRole("link", { name: "Compare headphones", exact: true }).press("Enter");
    await expect(page).toHaveURL(/\/compare$/);
    await expect(page.locator("html")).toHaveAttribute("data-route-state", "idle");
    await expect(page.locator("#route-veil")).toBeHidden();
    // A fallback resets waiting straight to idle, without the entering phase.
    expect(await routeStates.jsonValue()).toEqual(["idle", "exiting", "waiting", "entering"]);
    await expect(page.getByRole("main")).toBeFocused();
  });
});

test("guests can select two headphones and submit with the keyboard", async ({ page }) => {
  await openReadyShop(page);
  await page.getByRole("link", { name: "Compare headphones", exact: true }).press("Enter");
  await expect(page).toHaveURL(/\/compare$/);
  await expect(page.getByRole("heading", { name: "Compare headphones", level: 1 })).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page.getByRole("table")).toHaveCount(0);
  const first = page.getByRole("combobox", { name: "First headphone", exact: true });
  const second = page.getByRole("combobox", { name: "Second headphone", exact: true });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Back to the collection" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await first.press("ArrowDown");
  await expect(first).toHaveValue("apple-airpods-max");
  await page.keyboard.press("Tab");
  await expect(second).toBeFocused();
  await second.press("End");
  await expect(second).toHaveValue("bose-quietcomfort-25");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Compare", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(pair);
  const table = page.getByRole("table", { name: "Headphone comparison" });
  await expect(table.getByRole("columnheader")).toHaveText([
    "Feature",
    "Apple AirPods Max",
    "Bose QuietComfort 25",
  ]);
  await expect(table.getByRole("link")).toHaveCount(2);
  for (const link of await table.getByRole("link").all()) {
    const image = link.locator("img");
    await expect(image).toHaveAttribute("alt", "");
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
      .toBeGreaterThan(0);
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(table.getByRole("rowheader")).toHaveText([
    "Display price",
    "Chip",
    "Noise control",
    "Battery",
  ]);
  await expect(table.getByRole("row", { name: /Display price/ }).getByRole("cell")).toHaveText([
    "$449.00",
    "$159.00",
  ]);
  await expect(table.getByRole("row", { name: /^Chip/ }).getByRole("cell").last()).toHaveText(
    "Not listed",
  );
  await page.reload();
  await expect(first).toHaveValue("apple-airpods-max");
  await expect(second).toHaveValue("bose-quietcomfort-25");
});

test("browser Back restores comparison selectors with the original table order", async ({
  page,
}) => {
  // Capture native history restoration before a late hydration can mask it.
  await page.addInitScript(() => {
    window.addEventListener("pageshow", () => {
      const first = document.querySelector<HTMLSelectElement>('select[name="first"]');
      if (first) document.documentElement.dataset.restoredFirst = first.value;
    });
  });
  await page.goto(pair);
  const first = page.getByRole("combobox", { name: "First headphone", exact: true });
  const second = page.getByRole("combobox", { name: "Second headphone", exact: true });
  await first.selectOption("bose-quietcomfort-25");
  await second.selectOption("apple-airpods-max");
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page).toHaveURL("/compare?first=bose-quietcomfort-25&second=apple-airpods-max");
  await page.goBack();
  await expect(page).toHaveURL(pair);
  await expect(page.locator("html")).toHaveAttribute("data-restored-first", "apple-airpods-max");
  await expect(first).toHaveValue("apple-airpods-max");
  await expect(second).toHaveValue("bose-quietcomfort-25");
  await expect(page.getByRole("table").getByRole("columnheader")).toHaveText([
    "Feature",
    "Apple AirPods Max",
    "Bose QuietComfort 25",
  ]);
});

test("a headphone detail can preselect that model without comparing it to itself", async ({
  page,
}) => {
  await page.goto("/products/bose-quietcomfort-25");
  await page.getByRole("link", { name: "Compare headphones" }).click();
  await expect(page.getByRole("combobox", { name: "First headphone", exact: true })).toHaveValue(
    "bose-quietcomfort-25",
  );
  await expect(page.getByRole("combobox", { name: "Second headphone", exact: true })).toHaveValue(
    "",
  );
  await expect(page.getByRole("table")).toHaveCount(0);
});

for (const entry of ["product link", "Back"] as const) {
  test(`retained comparison follows ${entry} instead of stale choices (seed 0x23ec)`, async ({
    page,
    hasTouch,
  }) => {
    if (hasTouch) await page.setViewportSize({ width: 320, height: 740 });
    else await page.emulateMedia({ reducedMotion: "no-preference" });
    const main = page.getByRole("main");
    const table = main.getByRole("table");
    const first = main.getByRole("combobox", { name: "First headphone" });
    const second = main.getByRole("combobox", { name: "Second headphone" });
    const submit = main.getByRole("button", { name: "Compare", exact: true });
    const choices = ["apple-airpods-max", "bose-quietcomfort-25"];
    let seed = 0x23ec;
    for (let trial = 0; trial < choices.length; trial++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const index = seed % choices.length;
      const model = choices[index];
      const other = choices[1 - index];
      await page.goto(pair);
      await expect(main).toHaveAttribute("data-motion-ready", "true");
      await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
      const original = await page.evaluateHandle(() => document);
      if (entry === "Back") {
        const draft = index === 0 ? first : second;
        await draft.selectOption(other);
        await expect(draft).toHaveValue(other);
      }
      await table.getByRole("link").nth(index).press("Enter");
      await expect(page).toHaveURL(`/products/${model}`);
      await expect(main).toBeFocused();
      if (entry === "Back") {
        await page.goBack();
        await expect(page).toHaveURL(pair);
        await expect(table).toBeVisible();
        await expect(first).toHaveValue(choices[0]);
        await expect(second).toHaveValue(choices[1]);
      } else {
        await main.getByRole("link", { name: "Compare headphones" }).press("Enter");
        await expect(page).toHaveURL(`/compare?first=${model}`);
        await expect(main).toBeFocused();
        await expect(first).toHaveValue(model);
        await expect(second).toHaveValue("");
        await expect(table).toHaveCount(0);
        await submit.press("Enter");
        await expect(second).toBeFocused();
        await second.selectOption(other);
      }
      expect(await page.evaluate((doc) => doc === document, original)).toBe(true);
      const destination = entry === "Back" ? pair : `/compare?first=${model}&second=${other}`;
      const request = page.waitForRequest((req) => req.isNavigationRequest());
      await submit.press("Enter");
      expect(new URL((await request).url()).search).toBe(new URL(destination, page.url()).search);
      await expect(page).toHaveURL(destination);
      await expect(table).toBeVisible();
    }
  });
}

test("an unavailable selection keeps the valid choice and can be replaced", async ({ page }) => {
  const first = page.getByRole("combobox", { name: "First headphone", exact: true });
  const second = page.getByRole("combobox", { name: "Second headphone", exact: true });
  for (const rejected of [
    "not-a-product",
    "google-pixel-8",
    "bose-quietcomfort-25&second=bose-quietcomfort-25",
  ]) {
    await page.goto(`/compare?first=apple-airpods-max&second=${rejected}`);
    await expect(
      page
        .getByRole("main")
        .getByText("One or more selections are unavailable. Choose another headphone."),
    ).toBeVisible();
    await expect(first).toHaveValue("apple-airpods-max");
    await expect(second).toHaveValue("");
    await expect(page.getByRole("table")).toHaveCount(0);
  }
  await second.selectOption("bose-quietcomfort-25");
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByRole("table", { name: "Headphone comparison" })).toBeVisible();
});

test("restoring a comparison keeps ambiguous URL choices rejected (seed 0xcafe)", async ({
  page,
}) => {
  let seed = 0xcafe;
  const choices = ["apple-airpods-max", "bose-quietcomfort-25"];
  for (const field of ["first", "second"]) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    await page.goto(`${pair}&${field}=${choices[seed % choices.length]}`);
    const main = page.getByRole("main");
    await expect(main).toHaveAttribute("data-motion-ready", "true");
    const select = main.getByRole("combobox", {
      name: field === "first" ? "First headphone" : "Second headphone",
      exact: true,
    });
    await expect(select).toHaveValue("");
    const draft = choices[seed % choices.length];
    await select.selectOption(draft);
    await expect(select).toHaveValue(draft);
    await page.evaluate(() =>
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
    );
    await expect(select).toHaveValue("");
    await expect(page.getByRole("table")).toHaveCount(0);
  }
});

test("duplicate selections prompt for different headphones", async ({ page }) => {
  await page.goto("/compare?first=apple-airpods-max&second=apple-airpods-max");
  await expect(
    page.getByRole("main").getByText("Choose two different headphones to compare."),
  ).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
});

test("both columns and touch controls fit a 320px viewport", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(pair);
  const table = page.getByRole("table", { name: "Headphone comparison" });
  await expect(table).toBeVisible();
  expect(
    await table.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return (
        rect.left >= 0 &&
        rect.right <= document.documentElement.clientWidth &&
        el.scrollWidth <= el.clientWidth
      );
    }),
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
  for (const control of [
    page.getByRole("combobox", { name: "First headphone", exact: true }),
    page.getByRole("combobox", { name: "Second headphone", exact: true }),
    page.getByRole("button", { name: "Compare", exact: true }),
  ]) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  const report = await new AxeBuilder({ page }).include("#main").analyze();
  expect(report.violations).toEqual([]);
  if (info.project.name === "mobile") {
    await page
      .getByRole("combobox", { name: "First headphone" })
      .selectOption("bose-quietcomfort-25");
    await page
      .getByRole("combobox", { name: "Second headphone" })
      .selectOption("apple-airpods-max");
    await page.getByRole("button", { name: "Compare", exact: true }).tap();
    await expect(table.getByRole("columnheader").nth(1)).toHaveText("Bose QuietComfort 25");
  }
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("fixture preview explains that comparison requires JavaScript", async ({ page }) => {
    await page.goto("/shop");
    await page.getByRole("link", { name: "Compare headphones", exact: true }).click();
    await expect(
      page.getByText("The headphone comparison needs JavaScript in this demo preview."),
    ).toBeVisible();
    await expect(page.getByText("Loading headphone comparison…")).not.toBeVisible();
  });
});
