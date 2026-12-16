import { NextResponse, type NextRequest } from "next/server";
import { readBackendConfig } from "@/platform/config/backend";
import { createRequestClient, isIdentityCookieName } from "@/platform/supabase/client";
import { readClientIdentity } from "@/modules/identity/client-identity";
import { canEnterStaffWorkspace, safeLoginReturnPath } from "@/modules/identity/policy";

function isClosedEntry(path: string) {
  return path === "/signup" || path === "/forgot-password";
}

/** Route before streaming any private shell. Tools and mutations still authorize their own reads. */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (request.method === "POST" && isClosedEntry(path)) {
    return Response.json(
      { status: "unavailable" },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  const storefront =
    /^\/(?:$|(?:shop|about|collections|products|compare|cart|checkout|wishlist)(?:\/|$))/.test(
      path,
    );
  const privateView =
    /^\/(?:account|admin|staff)(?:\/|$)/.test(path) && path !== "/account/wishlist/state";
  const pageRequest = request.method === "GET" || request.method === "HEAD";
  const sessionCookie = request.cookies
    .getAll()
    .some(({ name }) => isIdentityCookieName(name) && !name.includes("-code-verifier"));
  if (storefront && !sessionCookie) return NextResponse.next();
  let response = NextResponse.next({ request });
  let destination: string | undefined;
  const login = new URL("/login", request.url);
  const next = safeLoginReturnPath(path);
  if (next !== "/account") login.searchParams.set("next", next);
  const configuration = readBackendConfig(process.env);
  // In a browser-only installation a leftover cookie cannot establish a settings
  // session. A configured provider outage still gets the normal unavailable UI.
  const settingsWithoutProvider =
    configuration.status === "unconfigured" &&
    path.startsWith("/account") &&
    path !== "/account/owner-setup";
  if (privateView && pageRequest && (!sessionCookie || settingsWithoutProvider))
    destination = login.pathname + login.search;
  // Closed public entry pages do not need a session lookup, even with an auth cookie.
  if (sessionCookie && configuration.status === "configured" && !isClosedEntry(path)) {
    try {
      const client = createRequestClient(
        configuration,
        {
          getAll: () => request.cookies.getAll(),
          setAll: (values, headers) => {
            for (const { name, value } of values) request.cookies.set(name, value);
            const previous = response.cookies.getAll();
            response = NextResponse.next({ request });
            for (const cookie of previous) response.cookies.set(cookie);
            for (const { name, value, options } of values)
              response.cookies.set(name, value, options);
            for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
          },
        },
        process.env.SHOPTHIE_APP_ORIGIN,
      );
      if (pageRequest && (storefront || privateView)) {
        const identity = await readClientIdentity(client);
        if (privateView && identity.status === "guest") destination = login.pathname + login.search;
        if (storefront) {
          if (canEnterStaffWorkspace(identity)) destination = "/admin";
          else if (identity.status === "mfa_required" && identity.role !== "customer")
            destination = "/account/security";
        }
      } else {
        // Refresh even for actions; their authorization stays at the action boundary.
        await client.auth.getClaims();
      }
    } catch {
      // An unavailable provider is not proof of a guest session.
    }
  }
  if (destination) {
    const redirected = NextResponse.redirect(new URL(destination, request.url));
    for (const cookie of response.cookies.getAll()) redirected.cookies.set(cookie);
    response = redirected;
  }
  response.headers.set("Cache-Control", "private, no-store, max-age=0, must-revalidate");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  return response;
}

export const config = {
  matcher: [
    "/login",
    "/signup",
    "/forgot-password",
    "/password-setup",
    "/account/:path*",
    "/staff",
    "/auth/:path*",
    "/admin/:path*",
    "/",
    "/shop",
    "/about",
    "/collections/:path*",
    "/products/:path*",
    "/compare",
    "/cart",
    "/checkout",
    "/wishlist",
  ],
};
