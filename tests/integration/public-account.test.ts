import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createPublicAccountHandlers } from "../../src/modules/identity/public-account/handlers.ts";
import type { PublicAccountPorts } from "../../src/modules/identity/public-account/handlers.ts";
import { createTurnstileVerifier } from "../../src/modules/identity/public-account/turnstile.ts";
import { POST as shippedSignup } from "../../src/app/api/signup/route.ts";
import { POST as shippedRecovery } from "../../src/app/api/forgot-password/route.ts";

const origin = "https://shopthie.test";
const email = "customer@example.invalid";
const validSignup = {
  email,
  username: "beta_customer-1",
  password: "synthetic-only-password",
  adultAttestation: "yes",
  turnstileToken: "synthetic-challenge",
};

function request(path: string, fields: Record<string, string> | URLSearchParams, from = origin) {
  return new Request(new URL(path, origin), {
    method: "POST",
    headers: { origin: from },
    body: new URLSearchParams(fields),
  });
}

function fixture() {
  const calls: string[] = [];
  const accounts = new Map<
    string,
    { identity: Readonly<{ username: string; role: string }>; confirmed: boolean }
  >();
  const confirm = new Map<string, string>();
  const mailbox: { to: string; purpose: string; link: string }[] = [];
  const ports: PublicAccountPorts = {
    origin,
    challenge: {
      verify: async ({ action, token }) => {
        calls.push(action);
        return token === validSignup.turnstileToken;
      },
    },
    invitation: {
      verify: async (input) => {
        calls.push("invitation");
        return input.email === email && input.proof === "fixture-invitation";
      },
    },
    auth: {
      async issueConfirmation(input) {
        calls.push("issue-confirmation");
        assert.deepEqual(input, {
          email,
          username: validSignup.username,
          password: validSignup.password,
          role: "customer",
          b8UsernameImmutable: true,
          confirmation: "required",
          destination: "/auth/confirm-signup",
        });
        assert.ok(Object.isFrozen(input));
        if (
          accounts.has(input.email) ||
          [...accounts.values()].some(({ identity }) => identity.username === input.username)
        )
          return null;
        accounts.set(input.email, {
          identity: Object.freeze({ username: input.username, role: input.role }),
          confirmed: false,
        });
        const link = new URL(input.destination, origin);
        link.searchParams.set("proof", "fixture-confirmation");
        confirm.set(link.href, input.email);
        return link.href;
      },
      recovery: {
        async findAccount() {
          throw new Error("Unexpected recovery call");
        },
        async issueLink() {
          throw new Error("Unexpected recovery call");
        },
        async verifyLink() {
          throw new Error("Unexpected recovery call");
        },
        async findAccountBySubject() {
          throw new Error("Unexpected recovery call");
        },
        async redeemLink() {
          throw new Error("Unexpected recovery call");
        },
      },
    },
    email: {
      isAvailable: async () => {
        calls.push("email-ready");
        return true;
      },
      send: async (message) => {
        calls.push("send");
        mailbox.push(message);
      },
    },
  };
  return {
    ports,
    calls,
    mailbox,
    accounts,
    signIn(address: string) {
      const account = accounts.get(address);
      return account?.confirmed ? account.identity : null;
    },
    confirmLink(link: string) {
      const address = confirm.get(link);
      if (!address) return false;
      confirm.delete(link);
      accounts.get(address)!.confirmed = true;
      return true;
    },
  };
}

for (const registration of ["invite-only", "open"] as const) {
  test(`${registration} enrollment only creates an immutable Customer pending email confirmation`, async () => {
    const f = fixture();
    const handlers = createPublicAccountHandlers({ registration, recovery: false }, f.ports);
    const input = { ...validSignup, username: "  Beta_Customer-1  " };
    const fields =
      registration === "invite-only" ? { ...input, invitation: "fixture-invitation" } : input;
    const response = await handlers.signup(
      request("/api/signup?next=https://elsewhere.invalid/", fields),
    );
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { status: "accepted" });
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get("location"), null);
    assert.deepEqual(f.calls, [
      ...(registration === "invite-only" ? ["invitation"] : []),
      "signup",
      "email-ready",
      "issue-confirmation",
      "send",
    ]);
    assert.equal(f.mailbox.length, 1);
    const [{ to, purpose, link }] = f.mailbox;
    assert.equal(to, email);
    assert.equal(purpose, "confirmation");
    assert.equal(f.signIn(email), null);
    assert.equal(f.confirmLink(link), true);
    assert.equal(f.confirmLink(link), false);
    assert.deepEqual(f.signIn(email), { username: validSignup.username, role: "customer" });
    assert.ok(Object.isFrozen(f.signIn(email)));
    assert.equal(f.accounts.size, 1);
  });
}

function recoveryFixture() {
  const f = fixture();
  const active = { subject: "customer-1", role: "customer", status: "active", confirmed: true };
  const proof = { subject: active.subject, purpose: "recovery", used: false, expired: false };
  const recovery = f.ports.auth.recovery;
  recovery.findAccount = async (address) => {
    f.calls.push("lookup");
    if (address === "error@example.invalid") throw new Error("Synthetic provider failure");
    if (address === "staff@example.invalid") return { ...active, role: "owner" };
    if (address === "unconfirmed@example.invalid") return { ...active, confirmed: false };
    if (address === "suspended@example.invalid") return { ...active, status: "suspended" };
    return address === email ? active : null;
  };
  recovery.issueLink = async ({ subject, destination }) => {
    assert.equal(subject, active.subject);
    assert.equal(destination, "/auth/recover-account");
    f.calls.push("issue-recovery");
    return `${origin}${destination}?proof=fixture-recovery`;
  };
  recovery.verifyLink = async (token) => {
    if (token === "fixture-used") return { ...proof, used: true };
    if (token === "fixture-expired") return { ...proof, expired: true };
    if (token === "fixture-confirmation") return { ...proof, purpose: "signup" };
    if (token === "fixture-wrong-subject") return { ...proof, subject: "someone-else" };
    return token === "fixture-recovery" ? proof : null;
  };
  recovery.findAccountBySubject = async () => active;
  recovery.redeemLink = async ({ token, subject, password }) => {
    assert.equal(token, "fixture-recovery");
    assert.equal(subject, active.subject);
    assert.equal(password, "synthetic-new-password");
    if (proof.used) return false;
    proof.used = true;
    f.calls.push("redeem");
    return true;
  };
  return { ...f, active };
}

test("recovery only emails an active confirmed Customer and never distinguishes account existence", async () => {
  const f = recoveryFixture();
  const handlers = createPublicAccountHandlers({ registration: "closed", recovery: true }, f.ports);
  const snapshots = [];
  for (const address of [
    email,
    "unknown@example.invalid",
    "staff@example.invalid",
    "unconfirmed@example.invalid",
    "suspended@example.invalid",
    "error@example.invalid",
  ]) {
    const response = await handlers.recover(
      request("/api/forgot-password?next=//elsewhere.invalid/", {
        email: address,
        turnstileToken: validSignup.turnstileToken,
      }),
    );
    assert.equal(response.status, 202);
    assert.equal(response.headers.get("cache-control"), "no-store");
    snapshots.push([Array.from(response.headers), await response.json()]);
  }
  for (const snapshot of snapshots) assert.deepEqual(snapshot, snapshots[0]);
  assert.deepEqual(snapshots[0][1], {
    status: "accepted",
    message: "If the account can receive recovery email, instructions will arrive shortly.",
  });
  assert.deepEqual(f.mailbox, [
    {
      to: email,
      purpose: "recovery",
      link: `${origin}/auth/recover-account?proof=fixture-recovery`,
    },
  ]);
  assert.deepEqual(f.calls.slice(0, 5), [
    "recovery",
    "email-ready",
    "lookup",
    "issue-recovery",
    "send",
  ]);
  assert.equal(f.calls.filter((call) => call === "issue-recovery").length, 1);
});

test("email-link recovery rejects stale and wrong-purpose proofs, rechecks Customer authority and redeems once", async () => {
  const f = recoveryFixture();
  const handlers = createPublicAccountHandlers({ registration: "closed", recovery: true }, f.ports);
  const completion = (token: string, confirmation = "synthetic-new-password") =>
    handlers.completeRecovery(
      request("/auth/recover-account", { token, password: "synthetic-new-password", confirmation }),
    );
  for (const token of [
    "",
    "fixture-used",
    "fixture-expired",
    "fixture-confirmation",
    "fixture-wrong-subject",
  ])
    assert.equal((await completion(token)).status, 400);
  assert.equal((await completion("fixture-recovery", "different-password")).status, 400);
  f.active.status = "suspended";
  assert.equal((await completion("fixture-recovery")).status, 400);
  f.active.status = "active";
  f.active.role = "owner";
  assert.equal((await completion("fixture-recovery")).status, 400);
  f.active.role = "customer";
  f.active.confirmed = false;
  assert.equal((await completion("fixture-recovery")).status, 400);
  f.active.confirmed = true;
  const outcomes = await Promise.all([
    completion("fixture-recovery"),
    completion("fixture-recovery"),
  ]);
  assert.deepEqual(outcomes.map((outcome) => outcome.status).sort(), [200, 400]);
  assert.deepEqual(f.calls, ["redeem"]);
});

for (const flow of ["signup", "recovery"] as const) {
  test(`${flow} requires a fresh Siteverify success for its own hostname and action`, async () => {
    const f = recoveryFixture();
    const handlers = createPublicAccountHandlers({ registration: "open", recovery: true }, f.ports);
    const submit = () =>
      flow === "signup"
        ? handlers.signup(request("/api/signup", validSignup))
        : handlers.recover(
            request("/api/forgot-password", { email, turnstileToken: validSignup.turnstileToken }),
          );
    const hostname = "shopthie.test";
    const success = { success: true, hostname, action: flow };
    const responses: (() => Response)[] = [
      () => Response.json({ ...success, hostname: "other.invalid" }),
      () => Response.json({ ...success, action: flow === "signup" ? "recovery" : "signup" }),
      () => Response.json({ ...success, success: "true" }),
      () => Response.json({ ...success, "error-codes": ["timeout-or-duplicate"] }),
      () => Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] }),
      () => Response.json(null),
      () => new Response("not JSON"),
      () => new Response(null, { status: 503 }),
      () => {
        throw new DOMException("Synthetic timeout", "TimeoutError");
      },
    ];
    for (const respond of responses) {
      f.ports.challenge = createTurnstileVerifier(
        { hostname, secret: "synthetic-secret" },
        async () => respond(),
      );
      assert.equal((await submit()).status, 400);
      assert.deepEqual(f.calls, []);
    }

    f.ports.challenge = createTurnstileVerifier({ hostname, secret: "" }, async () => {
      f.calls.push("unexpected-call");
      return Response.json(success);
    });
    assert.equal((await submit()).status, 400);
    assert.deepEqual(f.calls, []);

    let checks = 0;
    f.ports.challenge = createTurnstileVerifier(
      { hostname, secret: "synthetic-secret" },
      async (url, init) => {
        checks++;
        assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
        assert.equal(init?.method, "POST");
        assert.equal(init?.redirect, "error");
        assert.equal(init?.cache, "no-store");
        assert.ok(init?.signal instanceof AbortSignal);
        assert.deepEqual(Object.fromEntries(init?.body as URLSearchParams), {
          secret: "synthetic-secret",
          response: validSignup.turnstileToken,
        });
        return Response.json(success);
      },
    );
    assert.equal((await submit()).status, 202);
    assert.equal(checks, 1);
    assert.equal(f.mailbox.length, 1);
  });
}

test("shipped POST handlers deny before reading the submission or using network transport", async (t) => {
  const network = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network call");
  });
  for (const [handler, path] of [
    [shippedSignup, "/api/signup"],
    [shippedRecovery, "/api/forgot-password"],
  ] as const) {
    const submission = request(path, validSignup);
    let reads = 0;
    Object.defineProperty(submission, "body", {
      get() {
        reads++;
        throw new Error("Unexpected body read");
      },
    });
    const response = await handler(submission);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: "unavailable" });
    assert.equal(reads, 0);
  }
  assert.equal(network.mock.callCount(), 0);
});

test("closed pages skip configured session refresh; login still refreshes", async () => {
  const exports: { proxy?: (request: Request & { nextUrl: URL }) => Promise<Response> } = {};
  const source = readFileSync(new URL("../../src/proxy.ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
  const calls: string[] = [];
  vm.runInNewContext(code.outputText, {
    exports,
    Response,
    process: { env: {} },
    require: (id: string) => {
      if (id === "next/server") return { NextResponse: { next: () => new Response() } };
      if (id.endsWith("/backend")) return { readBackendConfig: () => ({ status: "configured" }) };
      if (id.endsWith("/client"))
        return {
          createRequestClient: () => {
            calls.push("auth-client");
            return {
              auth: {
                async getClaims() {
                  calls.push("get-claims");
                },
              },
            };
          },
        };
      throw new Error(`Unexpected proxy dependency: ${id}`);
    },
  });
  assert.ok(exports.proxy);
  const visit = (path: string, method: string) => {
    const nextUrl = new URL(path, origin);
    const req = new Request(nextUrl, { method, headers: { cookie: "shopthie-auth=synthetic" } });
    return exports.proxy!(Object.assign(req, { nextUrl }));
  };
  for (const path of ["/signup", "/forgot-password"]) {
    assert.match((await visit(path, "GET")).headers.get("cache-control")!, /no-store/);
    assert.equal((await visit(path, "POST")).status, 503);
    assert.deepEqual(calls, []);
  }
  await visit("/login", "GET");
  assert.deepEqual(calls, ["auth-client", "get-claims"]);
});

test("closed policies win even if synthetic ports are present", async () => {
  const f = recoveryFixture();
  const handlers = createPublicAccountHandlers(
    { registration: "closed", recovery: false },
    f.ports,
  );
  assert.equal((await handlers.signup(request("/api/signup", validSignup))).status, 503);
  assert.equal(
    (
      await handlers.recover(
        request("/api/forgot-password", { email, turnstileToken: validSignup.turnstileToken }),
      )
    ).status,
    503,
  );
  assert.equal((await handlers.completeRecovery(request("/auth/recover-account", {}))).status, 503);
  assert.deepEqual(f.calls, []);
});

test("invalid enrollment data, extra authority fields and foreign submissions never reach dependencies", async () => {
  const f = fixture();
  const handlers = createPublicAccountHandlers({ registration: "open", recovery: false }, f.ports);
  const missingAge = new URLSearchParams(validSignup);
  missingAge.delete("adultAttestation");
  const duplicate = new URLSearchParams(validSignup);
  duplicate.append("email", email);
  const invalid = [
    missingAge,
    duplicate,
    { ...validSignup, adultAttestation: "no" },
    { ...validSignup, username: "_ab" },
    { ...validSignup, username: "-ab" },
    { ...validSignup, username: "ab" },
    { ...validSignup, username: "x".repeat(31) },
    { ...validSignup, username: "Kelvin" },
    { ...validSignup, username: "some name" },
    { ...validSignup, email: `${email}\n` },
    { ...validSignup, password: "short" },
    { ...validSignup, turnstileToken: "" },
    { ...validSignup, turnstileToken: "x".repeat(2049) },
    { ...validSignup, dob: "2000-01-01" },
    { ...validSignup, role: "owner", confirmed: "true" },
    { ...validSignup, username: "x".repeat(16385) },
  ];
  for (const fields of invalid)
    assert.equal((await handlers.signup(request("/api/signup", fields))).status, 400);
  assert.equal(
    (await handlers.signup(request("/api/signup", validSignup, "https://foreign.invalid"))).status,
    400,
  );
  assert.equal(
    (
      await handlers.signup(
        new Request(`${origin}/api/signup`, {
          method: "POST",
          headers: { origin, "content-type": "application/x-www-form-urlencoded" },
          body: "password=%ff",
        }),
      )
    ).status,
    400,
  );
  assert.deepEqual(f.calls, []);
});

test("invite-only mode denies missing, untrusted, expired, differently bound or unavailable proof", async () => {
  const f = fixture();
  const handlers = createPublicAccountHandlers(
    { registration: "invite-only", recovery: false },
    f.ports,
  );
  assert.equal((await handlers.signup(request("/api/signup", validSignup))).status, 400);
  assert.deepEqual(f.calls, []);
  for (const fields of [
    { ...validSignup, invitation: "untrusted" },
    { ...validSignup, invitation: "expired" },
    { ...validSignup, invitation: "fixture-invitation", email: "other@example.invalid" },
  ])
    assert.equal((await handlers.signup(request("/api/signup", fields))).status, 400);
  f.ports.invitation.verify = async () => {
    f.calls.push("invitation");
    throw new Error("Synthetic outage");
  };
  assert.equal(
    (
      await handlers.signup(
        request("/api/signup", { ...validSignup, invitation: "fixture-invitation" }),
      )
    ).status,
    400,
  );
  assert.deepEqual(f.calls, Array(4).fill("invitation"));
});

test("disabled or unavailable delivery prevents account issuance and even recovery lookup", async () => {
  for (const variant of ["absent", "disabled", "unavailable"]) {
    const f = recoveryFixture();
    if (variant === "absent") delete f.ports.email;
    else
      f.ports.email!.isAvailable = async () => {
        f.calls.push("email-ready");
        if (variant === "unavailable") throw new Error("Synthetic outage");
        return false;
      };
    const handlers = createPublicAccountHandlers({ registration: "open", recovery: true }, f.ports);
    assert.equal((await handlers.signup(request("/api/signup", validSignup))).status, 503);
    assert.equal(
      (
        await handlers.recover(
          request("/api/forgot-password", { email, turnstileToken: validSignup.turnstileToken }),
        )
      ).status,
      202,
    );
    const readiness = variant === "absent" ? [] : ["email-ready"];
    assert.deepEqual(f.calls, ["signup", ...readiness, "recovery", ...readiness]);
    assert.equal(f.accounts.size, 0);
    assert.deepEqual(f.mailbox, []);
  }
});

test("delivery drops links outside the trusted origin or fixed purpose path", async () => {
  const f = recoveryFixture();
  const handlers = createPublicAccountHandlers({ registration: "open", recovery: true }, f.ports);
  f.ports.auth.issueConfirmation = async () => "https://foreign.invalid/auth/confirm-signup";
  f.ports.auth.recovery.issueLink = async () => `${origin}/password-setup`;
  assert.equal((await handlers.signup(request("/api/signup", validSignup))).status, 202);
  assert.equal(
    (
      await handlers.recover(
        request("/api/forgot-password", { email, turnstileToken: validSignup.turnstileToken }),
      )
    ).status,
    202,
  );
  assert.deepEqual(f.mailbox, []);
});
