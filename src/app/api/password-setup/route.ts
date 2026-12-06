import { createClient } from "@supabase/supabase-js";
import { readBackendConfig } from "@/platform/config/backend";
import { completePasswordSetup } from "@/modules/identity/password-setup/service";

export async function POST(request: Request) {
  const config = readBackendConfig({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NODE_ENV: process.env.NODE_ENV,
  });
  const origin = request.headers.get("origin") ?? "";
  const ownOrigin = new URL(request.url).origin;
  if (
    origin !== ownOrigin ||
    !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")
  )
    return Response.json(
      { ok: false, message: "Password setup failed. Check the email and code, then try again." },
      { status: 400 },
    );

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json(
      { ok: false, message: "Password setup failed. Check the email and code, then try again." },
      { status: 400 },
    );
  }
  const value = (key: string) => (typeof form.get(key) === "string" ? String(form.get(key)) : "");
  if (config.status !== "configured")
    return Response.json(
      { ok: false, message: "Password setup failed. Check the email and code, then try again." },
      { status: 503 },
    );

  const client = createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) =>
        fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) }),
    },
  });
  const result = await completePasswordSetup(client, {
    email: value("email"),
    token: value("token"),
    type: value("type"),
    password: value("password"),
    confirmation: value("confirmation"),
    origin: ownOrigin,
    requestOrigin: origin,
  });
  return Response.json(
    result.ok
      ? { ok: true, message: "Password set. Sign in to continue." }
      : { ok: false, message: "Password setup failed. Check the email and code, then try again." },
    { status: result.ok ? 200 : 400 },
  );
}
