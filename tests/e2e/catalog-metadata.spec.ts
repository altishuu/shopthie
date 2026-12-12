import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false, reducedMotion: "reduce" });

const crawler = { "User-Agent": "Slackbot" };

test("catalog pages render demo metadata and a linked breadcrumb trail without JavaScript", async ({
  page,
  request,
}) => {
  const noindex = '<meta name="robots" content="noindex, nofollow"';
  for (const [path, title, description] of [
    ["/shop", "The collection", "Explore Shopthie’s considered edit"],
    ["/collections/headphones", "Headphones", "Demo catalog: Over-ear designs"],
    ["/products/apple-airpods-max", "Apple AirPods Max", "Demo catalog: A sculptural over-ear"],
  ]) {
    const response = await request.get(path, { headers: crawler });
    expect(response.status()).toBe(200);
    const head = (await response.text()).split("</head>")[0];
    expect(head).toContain(`<title>${title} · Shopthie</title>`);
    expect(head).toContain(`<meta name="description" content="${description}`);
    expect(head).toContain(noindex);
  }

  await page.goto("/products/apple-airpods-max");
  const trail = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(trail.getByRole("listitem")).toHaveText([
    "Home",
    "Shop",
    "Headphones",
    "AirPods Max",
  ]);
  await expect(trail.locator('[aria-current="page"]')).toHaveText("AirPods Max");
  await expect(trail.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("href", "/");
  const category = trail.getByRole("link", { name: "Headphones", exact: true });
  await category.focus();
  await category.press("Enter");
  await expect(page).toHaveURL(/\/collections\/headphones$/);
  await expect(trail.getByRole("listitem")).toHaveText(["Home", "Shop", "Headphones"]);
  await expect(trail.locator('[aria-current="page"]')).toHaveText("Headphones");
  await trail.getByRole("link", { name: "Shop", exact: true }).click();
  await expect(page).toHaveURL(/\/shop$/);
  await expect(trail.getByRole("listitem")).toHaveText(["Home", "Shop"]);
  await expect(trail.locator('[aria-current="page"]')).toHaveText("Shop");
});

test("private routes and demo commerce pages retain server-rendered noindex", async ({
  request,
}) => {
  for (const path of ["/account", "/admin", "/login", "/cart", "/checkout", "/wishlist"]) {
    const response = await request.get(path, { headers: crawler });
    expect(response.status()).toBe(200);

    const head = (await response.text()).split("</head>")[0];
    expect(head).toContain('<meta name="robots" content="noindex, nofollow"');
  }
});
