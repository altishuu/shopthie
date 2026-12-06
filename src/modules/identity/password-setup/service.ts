import type { SupabaseClient } from "@supabase/supabase-js";

export type PasswordSetupInput = {
  email: string;
  token: string;
  type: string;
  password: string;
  confirmation: string;
  origin: string;
  requestOrigin: string;
};

const validEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;

export async function completePasswordSetup(client: SupabaseClient, input: PasswordSetupInput) {
  if (
    input.origin !== input.requestOrigin ||
    !validEmail(input.email) ||
    !/^\d{6,8}$/.test(input.token) ||
    !["invite", "recovery"].includes(input.type) ||
    input.password.length < 12 ||
    input.password.length > 128 ||
    input.password !== input.confirmation
  )
    return { ok: false as const };

  try {
    const verified = await client.auth.verifyOtp({
      email: input.email,
      token: input.token,
      type: input.type as "invite" | "recovery",
    });
    if (
      verified.error ||
      !verified.data.session ||
      verified.data.user?.email?.toLowerCase() !== input.email.toLowerCase()
    ) {
      await client.auth.signOut({ scope: "local" });
      return { ok: false as const };
    }
    const updated = await client.auth.updateUser({ password: input.password });
    await client.auth.signOut({ scope: "local" });
    return updated.error ? { ok: false as const } : { ok: true as const };
  } catch {
    try {
      await client.auth.signOut({ scope: "local" });
    } catch {
      /* discard local setup session */
    }
    return { ok: false as const };
  }
}
