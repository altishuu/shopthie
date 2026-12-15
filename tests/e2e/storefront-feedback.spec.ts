import { expect, test, type Page } from "@playwright/test";

const pixel = (page: Page) => page.locator('[data-product-card="google-pixel-8"]');
const drawer = (page: Page) => page.getByRole("dialog", { name: "Your bag", exact: true });

async function observeFeedback(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.dataset.feedback ??= "";
    });
    document.addEventListener("animationstart", (event) => {
      if (!event.animationName.startsWith("storefront-")) return;
      document.documentElement.dataset.feedback += `${event.animationName} `;
    });
  });
  return page.locator("html");
}

test("actual saves and adds give feedback without replacing focused controls or replaying on restore", async ({
  page,
}) => {
  const root = await observeFeedback(page);
  await page.goto("/shop?q=pixel");
  await page.addStyleTag({
    content: ".wishlist-heart-pop { animation-duration: 10s !important; }",
  });
  const save = pixel(page).getByRole("button", { name: "Save Pixel 8", exact: true });
  const remove = pixel(page).getByRole("button", {
    name: "Remove Pixel 8 from wishlist",
    exact: true,
  });
  await expect(save).toBeEnabled();
  const original = await save.elementHandle();
  await save.focus();
  await page.keyboard.press("Enter");
  await expect(remove).toBeFocused();
  expect(await remove.evaluate((button, original) => button === original, original)).toBe(true);
  await expect(root).toHaveAttribute("data-feedback", "storefront-save-pop ");
  await page.keyboard.press("Enter");
  await expect(save).toBeFocused();
  await expect(save).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Enter");
  await expect(root).toHaveAttribute("data-feedback", "storefront-save-pop storefront-save-pop ");
  await page.reload();
  await expect(remove).toBeEnabled();
  await expect(remove).toHaveAttribute("aria-pressed", "true");
  await expect(remove.locator("svg")).toHaveCSS("animation-name", "none");
  await expect(root).toHaveAttribute("data-feedback", "");

  await page.goto("/products/google-pixel-8");
  const add = page.getByRole("button", { name: "Add to bag" });
  await add.click();
  await expect(drawer(page).getByRole("spinbutton")).toHaveValue("1");
  await expect(drawer(page).getByText("1 item in your demo bag")).toBeVisible();
  await expect(root).toHaveAttribute("data-feedback", "storefront-bag-pulse ");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  const bag = page.getByRole("button", { name: "Open bag" });
  await expect(bag).toHaveText(/1$/);
  await expect(bag).toHaveAccessibleDescription("1 item in your demo bag");
  await page.reload();
  await expect(bag).toBeEnabled();
  await expect(bag).toHaveText(/1$/);
  await expect(root).toHaveAttribute("data-feedback", "");
  await bag.click();
  await expect(drawer(page).locator(".bag-count-badge")).toHaveCSS("animation-name", "none");
});

test("Back to the retained catalog preserves the save without replaying the heart", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const root = await observeFeedback(page);
  await page.goto("/shop?q=pixel");
  // Hold the real animation in flight through the route change.
  await page.addStyleTag({
    content: ".wishlist-heart-pop { animation-duration: 10s !important; }",
  });
  const originalDocument = await root.elementHandle();
  const card = pixel(page);
  const save = card.getByRole("button", { name: "Save Pixel 8", exact: true });
  const remove = card.getByRole("button", { name: "Remove Pixel 8 from wishlist", exact: true });
  await save.click();
  await expect(root).toHaveAttribute("data-feedback", "storefront-save-pop ");
  await expect(remove.locator("svg")).toHaveCSS("animation-name", "storefront-save-pop");
  await card.getByRole("link", { name: "View Pixel 8", exact: true }).click();
  await expect(page).toHaveURL(/\/products\/google-pixel-8$/);
  await expect(page.getByRole("button", { name: "Add to bag", exact: true })).toBeEnabled();
  await expect(root).toHaveAttribute("data-route-state", "idle");

  await page.goBack();
  await expect(page).toHaveURL("/shop?q=pixel");
  await expect(root).toHaveAttribute("data-route-state", "idle");
  expect(await root.evaluate((current, original) => current === original, originalDocument)).toBe(
    true,
  );
  await expect(remove).toBeEnabled();
  await expect(remove).toHaveAttribute("aria-pressed", "true");
  await expect(root).toHaveAttribute("data-feedback", "storefront-save-pop ");
  await expect(remove.locator("svg")).toHaveCSS("animation-name", "none");

  await remove.click();
  await expect(save).toHaveAttribute("aria-pressed", "false");
  await save.click();
  await expect(remove).toHaveAttribute("aria-pressed", "true");
  await expect(root).toHaveAttribute("data-feedback", "storefront-save-pop storefront-save-pop ");
});

test("catalog hover gives depth only to the image, and not on touch or reduced motion", async ({
  page,
  hasTouch,
}) => {
  await page.goto("/shop?q=pixel");
  const card = pixel(page);
  const stage = card.locator(".product-card-visual");
  const image = card.getByRole("img");
  const canHover = await page.evaluate(
    () => matchMedia("(hover: hover) and (pointer: fine)").matches,
  );
  expect(canHover).toBe(!hasTouch);
  await expect(card).toBeVisible();
  await expect(image).toHaveCSS("transform", "none");
  if (!canHover) {
    expect(hasTouch).toBe(true);
    const save = card.getByRole("button", { name: "Save Pixel 8", exact: true });
    await save.tap();
    await expect(card.getByRole("button", { name: /Remove Pixel 8/ })).toBeVisible();
    await expect(image).toHaveCSS("transform", "none");
    return;
  }
  await image.hover({ position: { x: 80, y: 85 } });
  await expect(image).toHaveCSS("transform", /^matrix3d\(/);
  await expect(stage).toHaveCSS("transform", "none");
  await expect(card).toHaveCSS("transform", "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(image).toHaveCSS("transform", "none");
});

test("reduced motion keeps saved state and the visible bag count without animation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const root = await observeFeedback(page);
  await page.goto("/products/google-pixel-8");
  await page.getByRole("button", { name: "Save Pixel 8" }).click();
  const saved = page.getByRole("button", { name: "Remove Pixel 8 from wishlist" });
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await expect(saved.locator("svg")).toHaveCSS("animation-name", "none");
  const add = page.getByRole("button", { name: "Add to bag", exact: true });
  await add.click();
  await expect(drawer(page).getByRole("spinbutton")).toHaveValue("1");
  const badge = drawer(page).locator(".bag-count-badge");
  await expect(badge).toHaveText("1");
  await expect(badge).toHaveCSS("animation-name", "none");
  await expect(drawer(page)).toHaveCSS("transform", "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(root).toHaveAttribute("data-motion-mode", "full");
  await expect(saved.locator("svg")).toHaveCSS("animation-name", "none");
  await expect(badge).toHaveCSS("animation-name", "none");
  await expect(drawer(page)).toHaveCSS("transform", "none");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await expect(page.getByRole("button", { name: "Open bag" })).toHaveText(/1$/);
  await expect(root).toHaveAttribute("data-feedback", "");
});

for (const feedback of ["save-pop", "bag-pulse"] as const) {
  test(`cancelling ${feedback} does not replay it when motion is restored`, async ({ page }) => {
    const root = await observeFeedback(page);
    await page.goto("/products/google-pixel-8");
    // Keep the real CSS animation in flight even on a loaded browser worker.
    await page.addStyleTag({
      content: ".wishlist-heart-pop, .bag-count-pulse { animation-duration: 10s !important; }",
    });
    const isSave = feedback === "save-pop";
    const trigger = page.getByRole("button", {
      name: isSave ? "Save Pixel 8" : "Add to bag",
      exact: true,
    });
    await trigger.click();
    const saved = page.getByRole("button", { name: "Remove Pixel 8 from wishlist", exact: true });
    const indicator = isSave ? saved.locator("svg") : drawer(page).locator(".bag-count-badge");
    const animation = `storefront-${feedback}`;
    await expect(root).toHaveAttribute("data-feedback", `${animation} `);
    await expect(indicator).toHaveCSS("animation-name", animation);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(root).toHaveAttribute("data-motion-mode", "reduced");
    await expect(indicator).toHaveCSS("animation-name", "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(root).toHaveAttribute("data-motion-mode", "full");
    await expect(indicator).toHaveCSS("animation-name", "none");
    await expect(root).toHaveAttribute("data-feedback", `${animation} `);
    if (isSave) {
      await expect(saved).toHaveAttribute("aria-pressed", "true");
      await saved.click();
    } else {
      await expect(indicator).toHaveText("1");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
    await trigger.click();
    await expect(root).toHaveAttribute("data-feedback", `${animation} ${animation} `);
  });
}

test("rapid adds commit both quantities with one drawer pulse and stable focus", async ({
  page,
}) => {
  const root = await observeFeedback(page);
  await page.goto("/products/google-pixel-8");
  const add = page.getByRole("button", { name: "Add to bag", exact: true });
  await expect(add).toBeEnabled();
  await add.evaluate((button: HTMLButtonElement) => {
    button.focus();
    button.click();
    button.click();
  });
  await expect(drawer(page).getByRole("spinbutton")).toHaveValue("2");
  await expect(drawer(page).locator(":focus")).toHaveCount(1);
  await expect(root).toHaveAttribute("data-feedback", "storefront-bag-pulse ");
  await expect(drawer(page).locator(".bag-count-badge")).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await expect(page.getByRole("button", { name: "Open bag" })).toHaveAccessibleDescription(
    "2 items in your demo bag",
  );
});

test("bag badge leaves room for the navigation toggle at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/products/google-pixel-8");
  const quantity = page.getByRole("spinbutton", { name: "Quantity", exact: true });
  const add = page.getByRole("button", { name: "Add to bag", exact: true });
  for (const storage of ["128 GB", "256 GB"]) {
    await page.getByRole("combobox", { name: "Product option" }).selectOption({ label: storage });
    await quantity.fill("5");
    await add.click();
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await page.goto("/shop");
  const shell = page.locator(".nav-shell");
  const menu = page.getByRole("button", { name: "Open navigation" });
  const bag = page.getByRole("button", { name: "Open bag" });
  await expect(bag).toBeEnabled();
  await expect(menu).toBeVisible();
  await expect(bag.locator(".bag-count-badge")).toHaveText("10");
  await expect(bag).toHaveAccessibleDescription("10 items in your demo bag");
  const shellBox = (await shell.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  const bagBox = (await bag.boundingBox())!;
  expect(bagBox.x + bagBox.width).toBeLessThanOrEqual(menuBox.x);
  expect(menuBox.x).toBeGreaterThanOrEqual(shellBox.x);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(shellBox.x + shellBox.width);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(320);
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
});
