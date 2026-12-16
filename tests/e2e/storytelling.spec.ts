import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Reading order, truthful product details, and primary actions stay independent of motion.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("home follows a deliberate editorial sequence with a real speaker feature", async ({
  page,
}) => {
  await page.goto("/");
  const chapters = await page
    .locator("main [data-home-chapter]")
    .evaluateAll((items) => items.map((item) => item.id));
  expect(chapters).toEqual([
    "flagship",
    "introduction",
    "home-considered-edit",
    "home-new-perspective",
    "home-listening-interlude",
    "story",
    "weekend-edit",
    "collection",
    "closing",
  ]);
  const feature = page.getByRole("region", { name: "A change of scene." });
  await expect(feature.getByRole("link", { name: /Explore JBL Flip 3/ })).toHaveAttribute(
    "href",
    "/products/jbl-flip-3",
  );
  await expect(feature.getByRole("link", { name: /speaker edit/ })).toHaveAttribute(
    "href",
    "/collections/speakers",
  );
  await expect(
    page.getByText(/best[- ]selling|best sellers|new arrivals|limited.time|sale ends/i),
  ).toHaveCount(0);
});

test("flagship story keeps the moving model and its facts in view in both directions", async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const model = page.locator("[data-headphone-story]");
  const canvas = model.locator("canvas[data-renderer='procedural-headphones']");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  await expect(model).toHaveAttribute("data-model-state", "active");
  await expect(canvas).toBeInViewport({ ratio: 0.99 });
  const pixels = () =>
    canvas.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
      let ink = 0,
        hash = 0;
      for (let i = 0; i < data.length; i += 64)
        if (data[i + 3] > 180) {
          ink++;
          hash = Math.imul(hash, 31) + data[i] + i;
        }
      return { coverage: (ink * 64) / data.length, hash };
    });
  const initial = await pixels();
  expect(initial.coverage).toBeGreaterThan(0.06);
  if (!isMobile) {
    const bounds = (await canvas.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width * 0.85, bounds.y + bounds.height * 0.3);
    await expect.poll(async () => (await pixels()).hash).not.toBe(initial.hash);
    await page.mouse.move(0, 0);
  }
  const top = await model.evaluate((el) => el.getBoundingClientRect().top + scrollY);
  let previous = initial.hash;
  // Reproducible offsets inside each chapter, including the original +360/+850 failures.
  let seed = 0xf04e321e;
  const jitter = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 100) - 50;
  for (const [offset, scene, fact] of [
    [360, "detail", "Apple H1 in each ear cup"],
    [850, "control", "Active Noise Cancellation and Transparency mode"],
    [850 + jitter(), "control", "Transparency mode"],
    [360 + jitter(), "detail", "Apple H1"],
    [0, "form", "Apple AirPods Max"],
  ] as const) {
    await page.evaluate((y) => scrollTo({ top: y, behavior: "instant" }), top + offset);
    await expect(model).toHaveAttribute("data-scene", scene);
    await expect(model).toContainText(fact);
    const number = model.locator("[data-scene-stat] strong");
    await expect(number).toHaveText(scene === "detail" ? "2" : "$449.00");
    await expect(number).toHaveCSS("animation-name", "headphone-pop");
    const picture = (await canvas.boundingBox())!;
    const copy = (await model.locator("[data-scene-copy]").boundingBox())!;
    expect(picture.y + picture.height).toBeLessThanOrEqual(copy.y);
    for (const element of [
      canvas,
      model.locator("h2"),
      model.locator("[data-scene-copy]"),
      model.locator("[data-scene-stat]"),
    ])
      await expect(element).toBeInViewport({ ratio: 0.99 });
    await expect.poll(async () => (await pixels()).hash).not.toBe(previous);
    const frame = await pixels();
    expect(frame.coverage).toBeGreaterThan(0.06);
    previous = frame.hash;
  }
  // At the turn the cup walls should still be solid, not disconnected slices.
  for (const offset of [710, 740, 770, 800, 830, 850]) {
    await page.evaluate((y) => scrollTo(0, y), top + offset);
    await expect.poll(async () => (await pixels()).hash).not.toBe(previous);
    previous = (await pixels()).hash;
    const gaps = await canvas.evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const { width, height } = canvas;
      const data = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
      let gaps = 0;
      for (let y = Math.floor(height * 0.62); y < height * 0.74; y += 3) {
        let segments = 0,
          inside = false;
        for (let x = 0; x < width; x++) {
          const solid = data[(y * width + x) * 4 + 3] > 180;
          if (solid && !inside) segments++;
          inside = solid;
        }
        if (segments > 2) gaps++;
      }
      return gaps;
    });
    expect(gaps, `gaps at ${offset}`).toBeLessThan(2);
  }
  await page.getByRole("link", { name: "Explore the edit" }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Shop AirPods Max" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/products\/apple-airpods-max$/);
  await expect(page.getByRole("main")).toBeFocused();
  await expect(model).toBeHidden();
});

test("mobile story preserves downstream heading geometry after reload and motion changes", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "This regression targets touch scroll restoration.");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.addInitScript(() => {
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
    if (navigation.type !== "reload") sessionStorage.clear();
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const story = page.locator("[data-headphone-story]");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  await expect(story).toHaveAttribute("data-model-state", "active");

  await story.getByRole("link", { name: /Continue/ }).click();
  const introduction = page.locator("#introduction h2");
  await expect(introduction).toBeInViewport({ ratio: 0.1 });
  const beforeReload = (await introduction.boundingBox())!.y;
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  await expect(introduction).toBeInViewport({ ratio: 0.1 });
  const afterReload = (await introduction.boundingBox())!.y;
  expect(Math.abs(afterReload - beforeReload)).toBeLessThan(180);

  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  await expect(story).toHaveAttribute("data-model-state", "active");
  const collection = page.locator("#collection h2");
  await page.evaluate(() => {
    const target = document.querySelector("#collection")!;
    scrollTo(0, target.getBoundingClientRect().top + scrollY - 100);
  });
  await expect(collection).toBeInViewport({ ratio: 0.1 });
  const beforeMotionChange = (await collection.boundingBox())!.y;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(async () => (await collection.boundingBox())!.y).toBeGreaterThan(0);
  const afterMotionChange = (await collection.boundingBox())!.y;
  expect(Math.abs(afterMotionChange - beforeMotionChange)).toBeLessThan(180);
});

test("flagship suspends offscreen even on tab return and respects motion changes", async ({
  page,
  isMobile,
}) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 740 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const stage = page.locator("[data-headphone-story]");
  await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
  await expect(stage).toHaveAttribute("data-render-count", /\d/);
  const frames = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
        ),
    );
  const visible = async (value: boolean) => {
    await page.evaluate((v) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: v ? "visible" : "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
    await frames();
  };
  const count = () => stage.getAttribute("data-render-count");
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(stage).not.toBeInViewport();
  await frames();
  const stopped = await count();
  await visible(false);
  await visible(true);
  expect(await count()).toBe(stopped);
  await visible(false);
  await page.evaluate(() => scrollTo(0, 0));
  await frames();
  expect(await count()).toBe(stopped);
  await visible(true);
  await expect.poll(count).not.toBe(stopped);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(stage).toHaveAttribute("data-model-state", "fallback");
  await expect(stage.locator("[data-poster]")).toHaveCSS("opacity", "1");
});

for (const mode of ["no JS", "reduced", "Save-Data", "no context", "draw failure"]) {
  test.describe(`flagship poster: ${mode}`, () => {
    test.use({ javaScriptEnabled: mode !== "no JS" });
    test("shows the photograph and product without drawing a model", async ({ page, isMobile }) => {
      if (isMobile) await page.setViewportSize({ width: 320, height: 740 });
      if (mode !== "reduced") await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.addInitScript((mode) => {
        if (mode === "Save-Data")
          Object.defineProperty(navigator, "connection", { value: { saveData: true } });
        if (mode === "no context")
          Object.defineProperty(HTMLCanvasElement.prototype, "getContext", { value: () => null });
        if (mode === "draw failure")
          CanvasRenderingContext2D.prototype.clearRect = () => {
            throw new Error("Graphics unavailable");
          };
      }, mode);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto("/");
      if (mode !== "no JS")
        await expect(page.locator("html")).toHaveAttribute("data-intro-state", "complete");
      const story = page.locator("[data-headphone-story]");
      await expect(story).toHaveAttribute("data-model-state", "fallback");
      await expect(story).not.toHaveAttribute("data-render-count", /\d/);
      const image = story.locator(".hero-product img[data-poster]");
      await expect(story.locator(".hero-product")).toHaveCSS("opacity", "1");
      await expect(story.locator("[data-scene-stat] strong")).toHaveCSS("animation-name", "none");
      await expect(story).toContainText("$449.00");
      await expect(story).toContainText("Apple H1 in each ear cup");
      await expect(story).toContainText("Active Noise Cancellation and Transparency mode");
      await expect(story.locator(".hero-product")).toBeInViewport({ ratio: 0.99 });
      await expect(image).toHaveCSS("opacity", "1");
      await expect
        .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      await expect(story.locator("canvas")).toHaveCSS("opacity", "0");
      await expect(story).toContainText("Apple AirPods Max");
      await expect(page.getByRole("link", { name: /Shop AirPods Max/ })).toHaveAttribute(
        "href",
        "/products/apple-airpods-max",
      );
      expect(errors).toEqual([]);
    });
  });
}

test("About explains its editorial principles and honest demo boundaries", async ({ page }) => {
  await page.goto("/about");
  const principles = page.getByRole("region", { name: "The way we look at things" });
  await expect(principles.getByRole("heading", { level: 3 })).toHaveCount(3);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("look closer");
  await expect(page.getByText(/no live inventory, payment processing/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Explore the collection/ })).toHaveAttribute(
    "href",
    "/shop",
  );
});

test("product storytelling exposes canonical specifications and links directly to purchase controls", async ({
  page,
}) => {
  await page.goto("/products/google-pixel-8");
  const story = page.getByRole("region", { name: "A closer look." });
  await expect(story).toContainText("Google Tensor G3");
  await expect(story).toContainText("128 GB / 256 GB");
  await expect(story.getByRole("link", { name: /Choose your configuration/ })).toHaveAttribute(
    "href",
    "#product-purchase",
  );
  await story.getByRole("link", { name: /Choose your configuration/ }).click();
  await expect(page.locator("#product-purchase")).toBeInViewport();
  await expect(page.getByRole("button", { name: /Add to bag/ }).first()).toBeEnabled();
  await page.getByRole("combobox", { name: "Product option" }).selectOption({ label: "256 GB" });
  await page
    .getByRole("button", { name: /Add to bag/ })
    .first()
    .click();
  await expect(page.getByRole("dialog", { name: "Your bag" })).toContainText("256 GB");
});

test("editorial pages retain readable accessible content at narrow and landscape sizes", async ({
  page,
}) => {
  for (const size of [
    { width: 320, height: 740 },
    { width: 568, height: 320 },
  ]) {
    await page.setViewportSize(size);
    for (const path of ["/", "/about", "/products/apple-airpods-max"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(result.violations, `${path} at ${size.width}`).toEqual([]);
    }
  }
});

test("mobile gallery keeps the image useful without consuming a full short viewport", async ({
  page,
}) => {
  for (const size of [
    { width: 390, height: 844 },
    { width: 320, height: 740 },
    { width: 568, height: 320 },
  ]) {
    await page.setViewportSize(size);
    await page.goto("/products/apple-airpods-max");
    await expect(page.locator(".gallery-stage")).toBeVisible();
    const stage = await page.locator(".gallery-stage").boundingBox();
    expect(stage!.height).toBeLessThanOrEqual(
      Math.max(220, Math.min(size.width * 0.85, size.height * 0.65)),
    );
    await expect(page.getByRole("button", { name: "Next photograph" })).toBeVisible();
    await page.getByRole("button", { name: "Next photograph" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Photograph 2 of 2" })).toBeVisible();
  }
});

test("short landscape navigation scrolls inside the viewport and closes on selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const nav = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(nav).toBeInViewport({ ratio: 1 });
  const credits = nav.getByRole("link", { name: "Image credits" });
  await credits.focus();
  await expect(credits).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.keyboard.press("Enter");
  await expect(nav).toBeHidden();
  await expect(page).toHaveURL(/#credits$/);
});
