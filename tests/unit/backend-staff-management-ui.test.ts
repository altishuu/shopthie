import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = new URL("../../", import.meta.url);
// TEST-only fictional DTOs/actions. This is not native identity, JWT or MFA proof.
const subject = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const target = {
  subject: "33333333-3333-4333-8333-333333333333",
  username: "Test_Customer",
  role: "customer",
  revision: 7,
};
const ready = { status: "ready", subject };
const response = (record: unknown = target, status = "ready") => ({
  status,
  message: "RAW PROVIDER SECRET",
  record,
});
function compile(path: string) {
  const url = new URL(path, root);
  assert.ok(existsSync(url), `${path} must exist`);
  return ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2017,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
}
type FixtureWindow = Window & {
  checks: number;
  calls: { kind: string; entries: [string, string][] }[];
  forms: FormData[];
  finishCheck: (value: unknown, index?: number) => void;
  finishAction: (value: unknown, index?: number) => void;
  rejectAction: () => void;
  renderStaff: (mode: "visible" | "hidden", initial?: unknown) => void;
  unmountStaff: () => void;
  staffFrames: number[];
};
async function fixture(strict = true) {
  const modules: Record<string, string> = {
    manager: compile("src/modules/staff-management/components/staff-management-manager.tsx"),
  };
  if (existsSync(new URL("src/modules/staff-management/policy.ts", root))) {
    modules["../policy"] = compile("src/modules/staff-management/policy.ts");
  }
  const environment = strict ? "development" : "production";
  for (const [name, file] of [
    ["react", `react/cjs/react.${environment}.js`],
    ["react/jsx-runtime", `react/cjs/react-jsx-runtime.${environment}.js`],
    ["react-dom", `react-dom/cjs/react-dom.${environment}.js`],
    ["react-dom/client", `react-dom/cjs/react-dom-client.${environment}.js`],
    ["scheduler", `scheduler/cjs/scheduler.${environment}.js`],
  ]) {
    const pkg = file.split("/")[0];
    modules[name] = readFileSync(
      new URL(file.slice(pkg.length + 1), `file://${require.resolve(`${pkg}/package.json`)}`),
      "utf8",
    );
  }
  const { chromium } = require("@playwright/test") as typeof import("@playwright/test");
  const browser = await chromium.launch({ headless: true, timeout: 10000 });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
    page.setDefaultTimeout(2500);
    page.setDefaultNavigationTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.route("http://staff-management-fixture.invalid/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<main><h1>TEST fixture — not native staff proof</h1><section class="identity-panel" id="fixture"></section></main>',
      }),
    );
    await page.goto("http://staff-management-fixture.invalid/");
    await page.addStyleTag({
      content:
        "*{box-sizing:border-box}body{margin:16px}" +
        readFileSync(new URL("src/app/identity.css", root), "utf8"),
    });
    if (existsSync(new URL("src/app/staff-management.css", root)))
      await page.addStyleTag({
        content: readFileSync(new URL("src/app/staff-management.css", root), "utf8"),
      });
    await page.addScriptTag({
      content: `(() => {
      const sources = ${JSON.stringify(modules)}, cache = {}, checks = [], actions = [];
      window.checks = 0; window.calls = []; window.forms = [];
      window.finishCheck = (value, index = checks.length - 1) => checks[index]?.resolve(value);
      window.finishAction = (value, index = actions.length - 1) => actions[index]?.resolve(value);
      window.rejectAction = () => actions.at(-1)?.reject(new Error('RAW PROVIDER SECRET'));
      const checkAction = async (...args) => {
        if(args.length) throw new Error('Readiness must be self-only');
        window.checks++; return new Promise((resolve,reject) => checks.push({resolve,reject}));
      };
      const action = kind => async data => {
        window.calls.push({kind,entries:Array.from(data.entries())}); window.forms.push(data);
        return new Promise((resolve,reject) => actions.push({resolve,reject}));
      };
      const lookupAction = action('lookup'), changeAction = action('change');
      function require(id) {
        if(cache[id]) return cache[id].exports;
        if(!sources[id]) throw new Error('Unmapped real dependency: '+id);
        const module = {exports:{}}; cache[id] = module;
        new Function('module','exports','require','process',sources[id])(module,module.exports,require,{env:{NODE_ENV:${JSON.stringify(environment)}}});
        return module.exports;
      }
      const React = require('react'), root = require('react-dom/client').createRoot(document.getElementById('fixture'));
      window.renderStaff = (mode, initial = ${JSON.stringify(ready)}) => {
        const child = React.createElement(React.Activity,{mode},React.createElement(require('manager').StaffManagementManager,{initial,checkAction,lookupAction,changeAction}));
        root.render(${strict} ? React.createElement(React.StrictMode,null,child) : child);
      };
      window.unmountStaff = () => root.unmount(); window.renderStaff('visible');
    })();`,
    });
    await page.getByRole("button", { name: "Refresh staff access", exact: true }).waitFor();
    return { browser, page, errors };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
type FixturePage = Awaited<ReturnType<typeof fixture>>["page"];
const settle = (page: FixturePage) =>
  page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
const calls = (page: FixturePage) =>
  page.evaluate(() => (window as unknown as FixtureWindow).calls);
async function allow(page: FixturePage, value: unknown = ready) {
  await page.evaluate((value) => (window as unknown as FixtureWindow).finishCheck(value), value);
  await settle(page);
}
async function lookup(page: FixturePage, record: unknown = target, username = "test_customer") {
  await page.getByLabel("Exact username").fill(username);
  await page.getByLabel("Lookup reason").selectOption("staff_assignment");
  await page.getByRole("button", { name: "Look up staff target", exact: true }).click();
  await page.evaluate(
    (value) => (window as unknown as FixtureWindow).finishAction(value),
    response(record),
  );
  await page.locator("[data-staff-target]").waitFor();
}

test("query/reason edits invalidate selections and late reads without opening a busy-overlap window", async () => {
  const { browser, page, errors } = await fixture();
  try {
    await allow(page);
    for (const edit of ["username", "reason"]) {
      await lookup(page);
      await page.getByRole("checkbox").check();
      if (edit === "username") await page.getByLabel("Exact username").fill("another_customer");
      else await page.getByLabel("Lookup reason").selectOption("account_security");
      assert.equal(await page.locator("[data-staff-target],input[type=checkbox]").count(), 0);
      await page.getByLabel("Exact username").fill("test_customer");
      const count = (await calls(page)).length;
      await page
        .locator("form")
        .first()
        .evaluate((form: HTMLFormElement) => {
          form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
          form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        });
      assert.equal((await calls(page)).length, count + 1);
      if (edit === "username") await page.getByLabel("Exact username").fill("another_customer");
      else await page.getByLabel("Lookup reason").selectOption("staff_assignment");
      await page
        .locator("form")
        .first()
        .evaluate((form: HTMLFormElement) =>
          form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
        );
      assert.equal(
        (await calls(page)).length,
        count + 1,
        "edits invalidate the result but cannot overlap the transport",
      );
      await page.evaluate(
        (value) => (window as unknown as FixtureWindow).finishAction(value),
        response(),
      );
      await settle(page);
      assert.equal(await page.locator("[data-staff-target],input[type=checkbox]").count(), 0);
      assert.equal(
        await page.locator(".staff-management-manager").getAttribute("aria-busy"),
        "false",
      );
      await lookup(page);
      assert.equal(await page.getByRole("checkbox").isChecked(), false);
    }
    const count = (await calls(page)).length;
    for (const username of ["ab", " bad_name", "person@example.invalid", "partial%", "élève"]) {
      await page.getByLabel("Exact username").fill(username);
      await page
        .locator("form")
        .first()
        .evaluate((form: HTMLFormElement) =>
          form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
        );
    }
    assert.equal((await calls(page)).length, count);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("self readiness fails closed for foreign/malformed states and renews only the same subject without target actions", async () => {
  const { browser, page, errors } = await fixture();
  const refresh = page.getByRole("button", { name: "Refresh staff access", exact: true });
  try {
    for (const value of [
      null,
      { status: "guest" },
      { status: "mfa_required" },
      { status: "denied", message: "RAW PROVIDER SECRET" },
      { status: "unavailable", message: "RAW PROVIDER SECRET" },
      { ...ready, subject: other },
      { ...ready, subject: `${subject}\n` },
      { ...ready, extra: true },
    ]) {
      await allow(page, value);
      assert.equal(await page.locator("input,select,[data-staff-target]").count(), 0);
      assert.doesNotMatch(await page.locator("body").innerText(), /RAW PROVIDER SECRET/);
      await refresh.click();
    }
    for (const kind of ["prototype", "accessor", "symbol"]) {
      await page.evaluate(
        ({ kind, value }) => {
          let result: object = value;
          if (kind === "prototype") result = Object.create(value);
          if (kind === "accessor")
            Object.defineProperty(result, "subject", {
              get() {
                throw new Error("RAW PROVIDER SECRET");
              },
            });
          if (kind === "symbol")
            Object.defineProperty(result, Symbol("private"), { value: "PRIVATE" });
          (window as unknown as FixtureWindow).finishCheck(result);
        },
        { kind, value: ready },
      );
      await settle(page);
      assert.equal(await page.locator("input,select,[data-staff-target]").count(), 0);
      await refresh.click();
    }
    await allow(page);
    assert.equal(await page.getByLabel("Exact username").inputValue(), "");
    assert.deepEqual(await calls(page), []);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("strict lookup envelopes distinguish neutral no-match and reject foreign, malformed or overbroad records without rendering diagnostics", async () => {
  const { browser, page, errors } = await fixture();
  try {
    await allow(page);
    await page.getByLabel("Exact username").fill("test_customer");
    await page.getByLabel("Lookup reason").selectOption("staff_assignment");
    const button = page.getByRole("button", { name: "Look up staff target", exact: true });
    const done = async () =>
      page.waitForFunction(
        () =>
          document.querySelector(".staff-management-manager")?.getAttribute("aria-busy") ===
          "false",
        undefined,
        { timeout: 2500 },
      );
    await button.click();
    await page.evaluate(
      (value) => (window as unknown as FixtureWindow).finishAction(value),
      response(null, "not_found"),
    );
    await done();
    assert.match(await page.getByRole("status").innerText(), /No eligible target match/);
    const invalid = [
      null,
      response(null),
      response(target, "not_found"),
      response(target, "error"),
      response(target, "success"),
      { ...response(), extra: "private@example.invalid" },
      { ...response(), message: 3 },
      response({ ...target, subject }),
      response({ ...target, subject: `${target.subject}\n` }),
      response({ ...target, username: "Other_Customer" }),
      response({ ...target, username: `${target.username}\r` }),
      response({ ...target, role: "owner" }),
      response({ ...target, revision: -1 }),
      response({ ...target, revision: 1.5 }),
      response({ ...target, revision: 2147483648 }),
      response({ ...target, email: "private@example.invalid" }),
    ];
    for (const value of invalid) {
      await button.click();
      await page.evaluate(
        (value) => (window as unknown as FixtureWindow).finishAction(value),
        value,
      );
      await done();
      assert.equal(
        await page.locator("[data-staff-target],input[type=checkbox]").count(),
        0,
        JSON.stringify(value),
      );
      assert.match(await page.getByRole("status").innerText(), /fresh lookup/i);
      assert.doesNotMatch(
        await page.locator("body").innerText(),
        /RAW PROVIDER SECRET|private@example/,
      );
    }
    for (const kind of ["prototype", "accessor", "symbol", "target-accessor", "rejected"]) {
      await button.click();
      await page.evaluate(
        ({ kind, value }) => {
          const fixture = window as unknown as FixtureWindow;
          if (kind === "rejected") {
            fixture.rejectAction();
            return;
          }
          let result: object = value;
          if (kind === "prototype") result = Object.create(value);
          if (kind === "accessor")
            Object.defineProperty(result, "record", {
              get() {
                throw new Error("RAW PROVIDER SECRET");
              },
            });
          if (kind === "symbol")
            Object.defineProperty(result, Symbol("private"), { value: "PRIVATE" });
          if (kind === "target-accessor")
            Object.defineProperty(value.record, "username", {
              get() {
                throw new Error("RAW PROVIDER SECRET");
              },
            });
          fixture.finishAction(result);
        },
        { kind, value: response() },
      );
      await done();
      assert.equal(await page.locator("[data-staff-target],input[type=checkbox]").count(), 0);
      assert.doesNotMatch(await page.locator("body").innerText(), /RAW PROVIDER SECRET|PRIVATE/);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("conflicts, foreign/case-changed/no-op/ABA mutation returns and transport uncertainty require manual fresh lookup without retry", async () => {
  const { browser, page, errors } = await fixture();
  try {
    await allow(page);
    const changed = { ...target, role: "admin", revision: 8 };
    for (const value of [
      response(null, "conflict"),
      response(null, "error"),
      response(target, "success"),
      response(changed),
      response({ ...changed, subject: other }, "success"),
      response({ ...changed, username: "test_customer" }, "success"),
      response({ ...changed, revision: 10 }, "success"),
      response({ ...changed, email: "private@example.invalid" }, "success"),
      { ...response(changed, "success"), extra: true },
      null,
    ]) {
      if ((await page.getByLabel("Exact username").count()) === 0) {
        await page.getByRole("button", { name: "Refresh staff access", exact: true }).click();
        await allow(page);
      }
      await lookup(page);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Assign Admin access", exact: true }).click();
      const count = (await calls(page)).length;
      if (value === null)
        await page.evaluate(() => (window as unknown as FixtureWindow).rejectAction());
      else
        await page.evaluate(
          (value) => (window as unknown as FixtureWindow).finishAction(value),
          value,
        );
      await page.waitForFunction(
        () =>
          document.querySelector(".staff-management-manager")?.getAttribute("aria-busy") ===
          "false",
        undefined,
        { timeout: 2500 },
      );
      assert.equal(await page.locator("[data-staff-target],input[type=checkbox]").count(), 0);
      assert.match(await page.getByRole("status").innerText(), /fresh lookup/i);
      assert.doesNotMatch(
        await page.getByRole("status").innerText(),
        /Role change confirmed|RAW PROVIDER SECRET/,
      );
      assert.equal((await calls(page)).length, count);
    }
    await lookup(page, { ...target, revision: 2147483647 });
    assert.equal(await page.getByRole("checkbox").isDisabled(), true);
    assert.equal(
      await page.getByRole("button", { name: "Assign Admin access", exact: true }).isDisabled(),
      true,
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

for (const strict of [false, true]) {
  test(`${strict ? "development StrictMode" : "production"}: Activity, page/account lifecycle and subject switching erase context and invalidate late checks/reads/writes`, async () => {
    const { browser, page, errors } = await fixture(strict);
    const refresh = page.getByRole("button", { name: "Refresh staff access", exact: true });
    const empty = async () => {
      assert.equal(await page.locator("[data-staff-target],input,select").count(), 0);
      assert.equal(
        await page.locator(".staff-management-manager").getAttribute("aria-busy"),
        "false",
      );
      assert.doesNotMatch(
        await page.getByRole("status").innerText(),
        /Target found|Role change confirmed|RAW PROVIDER SECRET/,
      );
    };
    const restore = async () => {
      await page.evaluate(() => (window as unknown as FixtureWindow).renderStaff("hidden"));
      await refresh.waitFor({ state: "hidden" });
      const before = await page.evaluate(() => (window as unknown as FixtureWindow).checks);
      await page.evaluate(() => {
        const fixture = window as unknown as FixtureWindow;
        fixture.staffFrames = [];
        const sample = () => {
          fixture.staffFrames.push(
            document.querySelectorAll("[data-staff-target],input,select").length,
          );
          if (fixture.staffFrames.length < 4) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
        fixture.renderStaff("visible");
      });
      await refresh.waitFor();
      await page.waitForFunction(
        (count) => (window as unknown as FixtureWindow).checks > count,
        before,
        { timeout: 2500 },
      );
      await page.waitForFunction(
        () => (window as unknown as FixtureWindow).staffFrames.length === 4,
        undefined,
        { timeout: 2500 },
      );
      assert.deepEqual(
        await page.evaluate(() => (window as unknown as FixtureWindow).staffFrames),
        [0, 0, 0, 0],
      );
    };
    try {
      await allow(page);
      await lookup(page);
      await page.getByRole("checkbox").check();
      await restore();
      assert.equal(await page.locator("[data-staff-target],input,select").count(), 0);
      await allow(page);
      assert.equal(await page.getByLabel("Exact username").inputValue(), "");
      assert.equal(await page.getByLabel("Lookup reason").inputValue(), "");
      assert.equal((await calls(page)).length, 1);
      // A pre-hide mutation may settle but cannot resurrect a record or a success notice.
      await lookup(page);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Assign Admin access", exact: true }).click();
      await restore();
      assert.equal(
        await page.evaluate(
          () => [...(window as unknown as FixtureWindow).forms.at(-1)!.keys()].length,
        ),
        0,
        "cleanup drops retained request context",
      );
      await allow(page);
      await page.evaluate(
        (value) => (window as unknown as FixtureWindow).finishAction(value),
        response({ ...target, role: "admin", revision: 8 }, "success"),
      );
      await settle(page);
      assert.equal(await page.locator("[data-staff-target]").count(), 0);
      assert.doesNotMatch(await page.getByRole("status").innerText(), /Role change confirmed/);
      assert.equal((await calls(page)).length, 3);
      // Also invalidate late identity readiness synchronously at pagehide.
      await refresh.click();
      await page.evaluate((value) => {
        window.dispatchEvent(new Event("pagehide"));
        (window as unknown as FixtureWindow).finishCheck(value);
      }, ready);
      await settle(page);
      await empty();
      for (const name of ["pagehide", "pageshow", "focus", "storage", "visibilitychange"]) {
        await refresh.click();
        await allow(page);
        await lookup(page);
        await page.getByRole("checkbox").check();
        const checks = await page.evaluate(() => (window as unknown as FixtureWindow).checks);
        const count = await page.evaluate((name) => {
          (name === "visibilitychange" ? document : window).dispatchEvent(new Event(name));
          return document.querySelectorAll("[data-staff-target],input,select").length;
        }, name);
        assert.equal(count, 0, `${name}: snapshot-time synchronous erasure`);
        await empty();
        assert.equal(
          await page.evaluate(() => (window as unknown as FixtureWindow).checks),
          checks,
          "lifecycle never automatically queries target or mutates",
        );
      }
      await refresh.click();
      await allow(page);
      await page.getByLabel("Exact username").fill("test_customer");
      await page.getByLabel("Lookup reason").selectOption("account_security");
      await page.getByRole("button", { name: "Look up staff target", exact: true }).click();
      const before = await page.evaluate(() => (window as unknown as FixtureWindow).checks);
      await page.evaluate(
        (value) => (window as unknown as FixtureWindow).renderStaff("visible", value),
        { status: "ready", subject: other },
      );
      await page.waitForFunction(
        (count) => (window as unknown as FixtureWindow).checks > count,
        before,
        { timeout: 2500 },
      );
      await page.evaluate(
        (value) => (window as unknown as FixtureWindow).finishAction(value),
        response(),
      );
      await allow(page, ready);
      await empty();
      await refresh.click();
      await allow(page, { status: "ready", subject: other });
      assert.equal(await page.getByLabel("Exact username").inputValue(), "");
      await lookup(page);
      assert.equal(await page.getByRole("checkbox").isChecked(), false);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Assign Admin access", exact: true }).click();
      const checks = await page.evaluate(() => (window as unknown as FixtureWindow).checks);
      await page.evaluate(() => (window as unknown as FixtureWindow).unmountStaff());
      assert.equal(
        await page.evaluate(
          () => [...(window as unknown as FixtureWindow).forms.at(-1)!.keys()].length,
        ),
        0,
      );
      await page.evaluate(
        (value) => {
          (window as unknown as FixtureWindow).finishAction(value);
          window.dispatchEvent(new Event("focus"));
          window.dispatchEvent(new Event("pageshow"));
        },
        response({ ...target, role: "admin", revision: 8 }, "success"),
      );
      await settle(page);
      assert.equal(await page.locator("#fixture").innerText(), "");
      assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).checks), checks);
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
}

test("observed MFA/self-check and action denial clear sensitive context; recovery never repeats target work", async () => {
  const { browser, page, errors } = await fixture();
  const refresh = page.getByRole("button", { name: "Refresh staff access", exact: true });
  try {
    await allow(page);
    await lookup(page);
    await page.getByRole("checkbox").check();
    await refresh.click();
    await allow(page, { status: "mfa_required" });
    assert.equal(await page.locator("[data-staff-target],input,select").count(), 0);
    assert.equal((await calls(page)).length, 1);
    await refresh.click();
    await allow(page);
    assert.equal(await page.getByLabel("Exact username").inputValue(), "");
    await lookup(page);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Assign Admin access", exact: true }).click();
    // Result envelopes intentionally carry no proof/deadline/provider details.
    await page.evaluate(
      (value) => (window as unknown as FixtureWindow).finishAction(value),
      response(null, "error"),
    );
    await settle(page);
    assert.equal(await page.locator("[data-staff-target],input,select").count(), 0);
    assert.equal(
      await page.locator(".staff-management-manager").getAttribute("aria-busy"),
      "false",
    );
    await refresh.click();
    await allow(page);
    assert.equal(await page.getByLabel("Exact username").inputValue(), "");
    assert.equal(await page.getByLabel("Lookup reason").inputValue(), "");
    assert.equal((await calls(page)).length, 3);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("320px and desktop controls remain 44px/16px with long target identifiers and scoped styles", async () => {
  const { browser, page, errors } = await fixture();
  try {
    await allow(page);
    const long = { ...target, username: "a".repeat(32) };
    await lookup(page, long, long.username);
    for (const width of [320, 1024]) {
      await page.setViewportSize({ width, height: 740 });
      for (const control of await page
        .locator(
          ".staff-management-manager :is(button,input:not([type=checkbox]),select,label:has(input[type=checkbox]))",
        )
        .all()) {
        const box = (await control.boundingBox())!;
        assert.ok(
          box.height >= 44,
          `${width}: ${await control.getAttribute("name")} height ${box.height}`,
        );
        assert.ok(
          await control.evaluate((node) => parseFloat(getComputedStyle(node).fontSize) >= 16),
          `${width}: 16px control text`,
        );
      }
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${width}: no overflow`,
      );
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

type Tree = { type: unknown; props: Record<string, unknown>; key?: string };
function elements(node: unknown): Tree[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== "object" || !("props" in node)) return [];
  const tree = node as Tree;
  return [tree, ...elements(tree.props.children)];
}
function route(state: unknown) {
  const exports: Record<string, unknown> = {};
  let reads = 0,
    connections = 0;
  const actions = {
    checkStaffManagementSessionAction() {},
    lookupStaffTargetAction() {},
    changeStaffRoleAction() {},
  };
  const routeRequire = (id: string) => {
    if (id.endsWith(".css")) return {};
    if (id === "next/link") return { default: "a" };
    if (id === "next/navigation")
      return {
        redirect: (href: string) => {
          throw new Error(`REDIRECT:${href}`);
        },
      };
    if (id === "next/server")
      return {
        connection: async () => {
          connections++;
        },
      };
    if (id.endsWith("/admin-workspace")) return { AdminWorkspace: "shell" };
    if (id.endsWith("/route-motion-ready")) return { RouteMotionReady: "marker" };
    if (id.endsWith("/staff-management-manager")) return { StaffManagementManager: "manager" };
    if (id === "@/modules/staff/workspace.server")
      return {
        readWorkspaceManagement: async () => {
          reads++;
          return state;
        },
      };
    if (id.endsWith("/actions")) return actions;
    return require(id);
  };
  new Function("exports", "require", compile("src/app/(staff)/admin/staff/page.tsx"))(
    exports,
    routeRequire,
  );
  const shell = (exports.default as () => Tree)();
  assert.equal(shell.type, "shell");
  assert.equal(shell.props.path, "/admin/staff");
  const suspense = shell.props.children as Tree;
  assert.equal(suspense.type, Symbol.for("react.suspense"));
  return {
    exports,
    actions,
    reads: () => reads,
    connections: () => connections,
    content: () => ((suspense.props.children as Tree[])[0].type as () => Promise<Tree>)(),
  };
}
test("SSR staff route protects guest/MFA/denied paths in the shell and Suspense, uses request-time reads and exact actions", async () => {
  const loaded = route(ready);
  assert.deepEqual(
    loaded.exports.metadata && (loaded.exports.metadata as { robots: unknown }).robots,
    { index: false, follow: false },
  );
  assert.equal(loaded.reads(), 0);
  const content = await loaded.content();
  assert.equal(loaded.connections(), 1);
  assert.equal(loaded.reads(), 1);
  const manager = elements(content).find((node) => node.type === "manager")!;
  assert.ok(manager);
  assert.equal(manager.key, subject);
  assert.deepEqual(manager.props, {
    initial: ready,
    checkAction: loaded.actions.checkStaffManagementSessionAction,
    lookupAction: loaded.actions.lookupStaffTargetAction,
    changeAction: loaded.actions.changeStaffRoleAction,
  });
  assert.equal(elements(content).filter((node) => node.type === "form").length, 0);
  await assert.rejects(route({ status: "guest" }).content, /REDIRECT:\/login/);
  const mfa = elements(await route({ status: "mfa_required" }).content());
  assert.equal(mfa.filter((node) => node.type === "manager").length, 0);

  assert.match(JSON.stringify(mfa), /within 5 minutes/i);
  for (const status of ["denied", "unavailable"]) {
    const tree = await route({ status, message: "RAW PROVIDER SECRET" }).content();
    assert.equal(elements(tree).filter((node) => node.type === "manager").length, 0);
    assert.doesNotMatch(JSON.stringify(tree), /RAW PROVIDER SECRET/);
  }
  // Existing /admin proxy is the HTTP private/no-store boundary, not an invented route export.
  const proxyExports: Record<string, unknown> = {};
  new Function("exports", "require", compile("src/proxy.ts"))(proxyExports, (id: string) => {
    if (id === "next/server") return { NextResponse: { next: () => ({ headers: new Headers() }) } };
    if (id.endsWith("/backend")) return { readBackendConfig: () => ({ status: "unavailable" }) };
    if (id.endsWith("/client")) return { isIdentityCookieName: (name: string) => name === "shopthie-auth" };
    if (id.endsWith("/client-identity")) return {};
    if (id.endsWith("/policy")) return { safeLoginReturnPath: () => "/account" };
    throw new Error(`Unexpected proxy import ${id}`);
  });
  const result = await (proxyExports.proxy as (request: object) => Promise<{ headers: Headers }>)(
    {
      method: "GET",
      url: "http://localhost/admin/staff",
      nextUrl: { pathname: "/admin/staff" },
      cookies: { getAll: () => [{ name: "shopthie-auth", value: "fixture" }] },
    },
  );
  assert.match(result.headers.get("Cache-Control")!, /private, no-store/);
  assert.ok((proxyExports.config as { matcher: string[] }).matcher.includes("/admin/:path*"));
});

test("only an explicitly confirmed opposite role binds the canonical display username, revision and exact target once", async () => {
  const { browser, page, errors } = await fixture();
  try {
    await allow(page);
    await lookup(page);
    const change = page.getByRole("button", { name: "Assign Admin access", exact: true });
    await change.waitFor();
    assert.equal(await change.isDisabled(), true);
    assert.equal(await page.getByRole("checkbox").isChecked(), false);
    assert.equal(await page.locator("select").count(), 1, "no free role selector");
    assert.equal(
      await page.getByRole("button", { name: "Remove Admin access", exact: true }).count(),
      0,
    );
    await page.getByRole("checkbox").check();
    await change.click();
    await page
      .locator("form")
      .first()
      .evaluate((form: HTMLFormElement) =>
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
      );
    assert.deepEqual((await calls(page))[1], {
      kind: "change",
      entries: [
        ["expected_subject", subject],
        ["username", "Test_Customer"],
        ["reason", "staff_assignment"],
        ["target_subject", target.subject],
        ["desired_role", "admin"],
        ["revision", "7"],
        ["confirm_change", "yes"],
      ],
    });
    assert.equal((await calls(page)).length, 2);
    assert.equal(await page.getByRole("checkbox").count(), 0);
    await page.evaluate(
      (value) => (window as unknown as FixtureWindow).finishAction(value),
      response({ ...target, role: "admin", revision: 8 }, "success"),
    );
    await page
      .getByRole("status")
      .filter({ hasText: /Role change confirmed/ })
      .waitFor();
    assert.equal(await page.locator("[data-staff-target]").count(), 0);
    assert.equal((await calls(page)).length, 2, "no automatic post-write lookup");
    assert.equal(
      await page.getByLabel("Exact username").inputValue(),
      "test_customer",
      "preserve the actual query separately from canonical mutation binding",
    );
    await lookup(page, { ...target, role: "admin", revision: 8 });
    assert.equal(await page.getByRole("checkbox").isChecked(), false);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Remove Admin access", exact: true }).click();
    assert.deepEqual((await calls(page))[3].entries.slice(-4), [
      ["target_subject", target.subject],
      ["desired_role", "customer"],
      ["revision", "8"],
      ["confirm_change", "yes"],
    ]);
    await page.evaluate(
      (value) => (window as unknown as FixtureWindow).finishAction(value),
      response({ ...target, revision: 9 }, "success"),
    );
    await page
      .getByRole("status")
      .filter({ hasText: /Role change confirmed/ })
      .waitFor();
    assert.match(
      await page.locator("body").innerText(),
      /within 5 minutes[\s\S]*verified authenticator[\s\S]*does not[\s\S]*provider sessions[\s\S]*not exposed/i,
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("development StrictMode requires fresh self readiness and exact explicit audited lookup with preserved display case", async () => {
  const { browser, page, errors } = await fixture();
  try {
    assert.equal(await page.evaluate(() => (window as unknown as FixtureWindow).checks), 2);
    assert.equal(await page.getByLabel("Exact username").count(), 0);
    assert.deepEqual(await calls(page), []);
    await allow(page);
    await page.evaluate((value) => (window as unknown as FixtureWindow).finishCheck(value, 0), {
      status: "ready",
      subject: other,
    });
    await lookup(page);
    assert.deepEqual(await calls(page), [
      {
        kind: "lookup",
        entries: [
          ["expected_subject", subject],
          ["username", "test_customer"],
          ["reason", "staff_assignment"],
        ],
      },
    ]);
    assert.equal(await page.getByLabel("Exact username").inputValue(), "test_customer");
    assert.match(
      await page.locator("[data-staff-target]").innerText(),
      /Test_Customer[\s\S]*customer[\s\S]*7/,
    );
    assert.doesNotMatch(await page.locator("body").innerText(), /RAW PROVIDER SECRET/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
