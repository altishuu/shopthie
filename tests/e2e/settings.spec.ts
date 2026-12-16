import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.skip(process.env.SHOPTHIE_WORKSPACE_BROWSER_TEST !== "1", "isolated settings provider only");
test.use({ screenshot: "off", trace: "off", video: "off" });
const enabled =
  process.env.SHOPTHIE_WISHLIST_BROWSER_TEST === "1" &&
  process.env.SHOPTHIE_WORKSPACE_CATALOG_MODE !== "fixture";
const provider = "http://127.0.0.1:3132";
const sections = (page: Page) => page.getByRole("navigation", { name: "Account sections" });
async function signIn(page: Page, role: string) {
  const session = await page.request.get(`${provider}/test/session/${role}`);
  const value = await session.text();
  expect(session.ok() && value.startsWith("base64-")).toBe(true);
  await page
    .context()
    .addCookies([{ name: "shopthie-auth", value, url: "http://127.0.0.1:3131", httpOnly: true }]);
}
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
test.beforeEach(async ({ request }) => {
  expect((await request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
});
for (const width of [320, 1280]) {
  test(`personal workspace navigation and sign out at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signIn(page, "customer");
    await page.goto("/account");
    await expect(page.getByText("Verified email")).toBeVisible();
    await expect(page.getByText("Authenticator not set up")).toBeVisible();
    const saved = sections(page).getByRole("link", { name: "Saved items" });
    if (enabled) {
      await saved.press("Enter");
      await expect(saved).toHaveAttribute("aria-current", "page");
      await expect(page.getByText("Nothing saved to this account yet.")).toBeVisible();
      await noOverflow(page);
    } else {
      await expect(saved).toHaveCount(0);
      await expect(page.locator('a[href="/account/wishlist"]')).toHaveCount(0);
    }
    await sections(page).getByRole("link", { name: "Profile" }).press("Enter");
    await expect(page.getByLabel("Username", { exact: true })).toHaveValue("Fixture_Customer");
    await noOverflow(page);
    const signOut = page.getByRole("button", { name: "Sign out", exact: true });
    await expect(signOut).toHaveCount(1);
    await signOut.press("Enter");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByText("customer@example.invalid")).toHaveCount(0);
    await expect(page.locator('input[name="username"]')).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
    await expect(sections(page)).toHaveCount(0);
    await expect(page.getByText("customer@example.invalid")).toHaveCount(0);
    await expect(page.locator('input[name="username"]')).toHaveCount(0);
  });
}
test("profile discard uses the last confirmed values and clears stale success", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await signIn(page, "customer");
  await page.goto("/account/profile");
  const phone = page.getByLabel("Phone (optional)");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  const original = await phone.inputValue();
  const value = original === "+12025550123" ? "+12025550124" : "+12025550123";
  await phone.fill(value);
  const save = page.getByRole("button", { name: "Save profile" });
  await save.press("Enter");
  await expect(page.getByText("Profile saved.")).toBeVisible();
  await phone.fill("+123");
  await expect(page.getByText("Profile saved.")).toHaveCount(0);
  await page.getByRole("button", { name: "Discard changes" }).press("Enter");
  await expect(phone).toHaveValue(value);
  await expect(phone).toBeFocused();
  await page.reload();
  await expect(phone).toHaveValue(value);
  await noOverflow(page);
  await phone.fill(original);
  await save.click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
});

test("keyboard address editing returns to its trigger and preserves region after rejection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await signIn(page, "customer");
  await page.goto("/account/addresses");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  const add = page.getByRole("button", { name: "Add address" });
  await add.press("Enter");
  const label = page.getByLabel("Label (optional)");
  await expect(label).toBeFocused();
  await label.fill("Test desk");
  const recipient = page.getByLabel("Recipient (required)");
  await recipient.fill(" Leading space");
  await page.getByLabel("Address line 1 (required)").fill("1 Synthetic Way");
  const country = page.getByLabel("Country (required)");
  await country.selectOption("US");
  const region = page.locator('select[name="subdivision_code"]');
  await region.selectOption({ label: "California" });
  const selected = await region.inputValue();
  await page.getByLabel(/Locality/).fill("Fixture City");
  await page.getByLabel(/Postal code/).fill("90001");
  const save = page.getByRole("button", { name: "Save address" });
  await save.press("Enter");
  await expect(page.getByRole("main").getByRole("alert")).toBeFocused();
  await expect(country).toHaveValue("US");
  await expect(region).toHaveValue(selected);
  await noOverflow(page);
  await recipient.fill("Example Recipient");
  await save.press("Enter");
  const edit = page.getByRole("button", { name: "Edit address 1" });
  await expect(edit).toBeEnabled();
  await edit.press("Enter");
  await expect(label).toBeFocused();
  await label.fill("Discarded");
  await page.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(edit).toBeFocused();
  await expect(page.getByRole("heading", { name: "Test desk" })).toBeVisible();
  const remove = page.getByRole("button", { name: "Delete address 1" });
  await remove.press("Enter");
  await expect(page.getByRole("button", { name: "Keep address" })).toBeFocused();
  await page.getByRole("button", { name: "Confirm delete" }).press("Enter");
  await expect(edit).toHaveCount(0);
  await expect(add).toBeEnabled();
});

test("profile history and refocus cannot expose the previous shopper", async ({ page }) => {
  test.skip(!enabled, "needs second local shopper");

  await signIn(page, "customer");
  await page.goto("/account/profile");
  const username = page.getByLabel("Username", { exact: true });
  await expect(username).toHaveValue("Fixture_Customer");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await signIn(page, "wishlist-other");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(username).toHaveValue("");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await sections(page).getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("wishlist-other@example.invalid")).toBeVisible();
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await signIn(page, "customer");
  await page.goBack();
  await expect(username).toHaveValue("Fixture_Customer");
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await page.goForward();
  await expect(page.getByText("customer@example.invalid")).toBeVisible();
  await expect(page.getByText("wishlist-other@example.invalid")).toHaveCount(0);
  await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await page.context().clearCookies();
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })),
  );
  await expect(page.getByText("customer@example.invalid")).not.toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await expect(page).toHaveURL(/\/login/);
});

test("settings panels fit a 320px screen with accessible labels and contrast", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await signIn(page, "customer");
  for (const section of [
    "",
    "/profile",
    "/addresses",
    "/security",
    ...(enabled ? ["/wishlist"] : []),
  ]) {
    await page.goto(`/account${section}`);
    await expect(page.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
    if (section === "/wishlist") await expect(page.getByLabel("Product to save")).toBeVisible();
    await noOverflow(page);
    const { violations } = await new AxeBuilder({ page })
      .include("#main")
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(
      violations.map(({ id, nodes }) => [id, nodes.map((n) => n.target)]),
      section,
    ).toEqual([]);
  }
});

test("signing out in another open tab retires shopper hearts and the private profile", async ({
  page,
  context,
}) => {
  test.skip(!enabled, "managed wishlist gate");
  await signIn(page, "customer");
  await page.goto("/shop");
  await page.getByRole("button", { name: "Save AirPods Max", exact: true }).click();
  const remove = page.getByRole("button", { name: "Remove AirPods Max from wishlist" });
  await expect(remove).toBeVisible();
  const profile = await context.newPage();
  await profile.goto("/account/profile");
  await expect(profile.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await expect(profile.getByLabel("Username", { exact: true })).toHaveValue("Fixture_Customer");
  const settings = await context.newPage();
  await settings.goto("/account");
  await expect(settings.getByRole("main")).toHaveAttribute("data-motion-ready", "true");
  await settings.getByRole("button", { name: "Sign out" }).click();
  await expect(settings).toHaveURL(/\/login$/);
  await expect(remove).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save AirPods Max", exact: true })).toBeEnabled();
  await expect(profile).toHaveURL(/\/login/);
  await expect(profile.getByLabel("Username", { exact: true })).toHaveCount(0);
});

test("a settings outage preserves sign-out and offers in-place recovery without stale fields", async ({
  page,
}) => {
  await signIn(page, "customer");
  expect((await page.request.post(`${provider}/test/settings/off`)).ok()).toBe(true);
  await page.goto("/account/profile");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("unavailable");
  await expect(page.getByLabel("Username", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect((await page.request.post(`${provider}/test/reset-catalog`)).ok()).toBe(true);
  await page.getByRole("link", { name: "Retry profile" }).press("Enter");
  await expect(page.getByLabel("Username", { exact: true })).toHaveValue("Fixture_Customer");
});

test("staff and pending MFA sessions cannot enter shopper saves", async ({ page }) => {
  for (const role of ["owner-aal1", "admin"]) {
    await signIn(page, role);
    await page.goto("/account");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: role === "admin" ? "Your account." : "Account security.",
      }),
    ).toBeVisible();
    await expect(page.locator('a[href="/account/wishlist"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(1);
    if (enabled) {
      const response = await page.request.get("/account/wishlist/state");
      expect(response.status()).toBe(403);
      expect(await response.json()).toEqual({
        status: role === "admin" ? "denied" : "mfa_required",
      });
    }
  }
});
