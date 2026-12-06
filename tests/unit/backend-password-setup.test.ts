import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { completePasswordSetup } from "../../src/modules/identity/password-setup/service.ts";

test("password setup uses real SDK OTP verification and update on isolated client", async () => {
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  const client = createClient("https://password-fixture.invalid", "sb_publishable_fixture", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        requests.push({ path: url.pathname, body });
        if (url.pathname === "/auth/v1/verify")
          return Response.json({
            access_token: "synthetic-access",
            refresh_token: "synthetic-refresh",
            token_type: "bearer",
            expires_in: 3600,
            user: {
              id: "user-1",
              email: "person@example.test",
              app_metadata: {},
              user_metadata: {},
              aud: "authenticated",
              created_at: "2026-01-01T00:00:00Z",
            },
          });
        if (url.pathname === "/auth/v1/user")
          return Response.json({
            id: "user-1",
            email: "person@example.test",
            app_metadata: {},
            user_metadata: {},
            aud: "authenticated",
            created_at: "2026-01-01T00:00:00Z",
          });
        throw new Error(`Unexpected request: ${url.pathname}`);
      },
    },
  });
  assert.deepEqual(
    await completePasswordSetup(client, {
      email: "person@example.test",
      token: "123456",
      type: "recovery",
      password: "NewSafePass123!",
      confirmation: "NewSafePass123!",
      origin: "https://shopthie.test",
      requestOrigin: "https://shopthie.test",
    }),
    { ok: true },
  );
  assert.deepEqual(
    requests.map((request) => request.path),
    ["/auth/v1/verify", "/auth/v1/user", "/auth/v1/logout"],
  );
  assert.equal(requests[0]?.body.type, "recovery");
  assert.equal(requests[1]?.body.password, "NewSafePass123!");
});

test("rejects invalid form and origin before network access and hides provider errors", async () => {
  let calls = 0;
  const client = createClient("https://password-fixture.invalid", "sb_publishable_fixture", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async () => {
        calls++;
        return new Response("{}", { status: 400 });
      },
    },
  });
  const input = {
    email: "x",
    token: "secret",
    type: "signup",
    password: "short",
    confirmation: "mismatch",
    origin: "https://shopthie.test",
    requestOrigin: "https://attacker.test",
  };
  assert.deepEqual(await completePasswordSetup(client, input), { ok: false });
  assert.equal(calls, 0);
  assert.deepEqual(
    await completePasswordSetup(client, {
      ...input,
      email: "person@example.test",
      token: "123456",
      type: "invite",
      password: "NewSafePass123!",
      confirmation: "NewSafePass123!",
      requestOrigin: "https://shopthie.test",
    }),
    { ok: false },
  );
  assert.equal(calls, 1);
});
