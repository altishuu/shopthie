import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const pair = "/compare?first=apple-airpods-max&second=bose-quietcomfort-25";

test.use({ reducedMotion: "reduce" });

test("guests can select two headphones and submit with the keyboard", async ({ page }) => {
  await page.goto("/shop");
  await page.getByRole("link", { name: "Compare headphones", exact: true }).press("Enter");
  await expect(page).toHaveURL(/\/compare$/);
  await expect(page.getByRole("heading", { name: "Compare headphones", level: 1 })).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  const first = page.getByRole("combobox", { name: "First headphone", exact: true });
  const second = page.getByRole("combobox", { name: "Second headphone", exact: true });
  await first.focus();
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
