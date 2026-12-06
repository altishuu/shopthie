import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
test("account security setup and sign-out controls have a clear touch gap", async () => {
  const { chromium } = require("@playwright/test") as typeof import("@playwright/test");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const root = new URL("../../", import.meta.url);
    await page.setContent(`<main class="identity-panel">
      <div class="security-manager">
        <p class="identity-description">Add an authenticator app for an extra sign-in check.</p>
        <form class="identity-form" aria-label="Set up authenticator"><p class="security-help">Keep a secure backup of your authenticator before enabling this extra sign-in check.</p><fieldset><button class="identity-button">Set up authenticator</button></fieldset></form>
        <p class="identity-form-status" role="status"></p>
      </div>
      <form data-signout><button class="identity-button">Sign out</button></form>
    </main>`);
    await page.addStyleTag({
      content: `*{box-sizing:border-box}body{margin:0;padding:24px}.identity-panel{width:342px;padding:24px}${readFileSync(new URL("src/app/identity.css", root), "utf8")}${readFileSync(new URL("src/app/security.css", root), "utf8")}`,
    });
    const boxes = await page.evaluate(() => {
      const setup = document
        .querySelector('[aria-label="Set up authenticator"] .identity-button')!
        .getBoundingClientRect();
      const signout = document
        .querySelector("[data-signout] .identity-button")!
        .getBoundingClientRect();
      return {
        gap: signout.top - setup.bottom,
        setupHeight: setup.height,
        signoutHeight: signout.height,
      };
    });
    assert.ok(boxes.gap >= 24, `expected at least 24px separation, got ${boxes.gap}px`);
    assert.ok(boxes.setupHeight >= 44 && boxes.signoutHeight >= 44);
  } finally {
    await browser.close();
  }
});
