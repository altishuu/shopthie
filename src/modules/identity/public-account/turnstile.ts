import "server-only";
import type { ChallengeVerifier } from "./handlers.ts";

const siteverifyUrl = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Unwired: both trusted settings and transport must be supplied by server code. */
export function createTurnstileVerifier(
  { hostname, secret }: { hostname: string; secret: string },
  transport: typeof fetch,
): ChallengeVerifier {
  return {
    async verify({ token, action }) {
      if (!hostname || !secret || !token || token.length > 2048) return false;
      try {
        const response = await transport(siteverifyUrl, {
          method: "POST",
          body: new URLSearchParams({ secret, response: token }),
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
          redirect: "error",
        });
        if (!response.ok) return false;
        const result: unknown = await response.json();
        if (!result || typeof result !== "object" || Array.isArray(result)) return false;
        const payload = result as Record<string, unknown>;
        const errors = payload["error-codes"];
        return (
          payload.success === true &&
          payload.hostname === hostname &&
          payload.action === action &&
          (errors === undefined || (Array.isArray(errors) && errors.length === 0))
        );
      } catch {
        return false;
      }
    },
  };
}
