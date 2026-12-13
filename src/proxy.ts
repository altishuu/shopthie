import { NextResponse, type NextRequest } from "next/server";
import { readBackendConfig } from "@/platform/config/backend";
import { createRequestClient } from "@/platform/supabase/client";

function isClosedEntry(path: string) {
  return path === "/signup" || path === "/forgot-password";
}

/** Refresh only account/auth requests, not the public animated storefront. Authorization stays at reads. */
export async function proxy(request: NextRequest) {
  if (request.method === "POST" && isClosedEntry(request.nextUrl.pathname)) {
    return Response.json(
      { status: "unavailable" },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
  let response = NextResponse.next({ request });
  const configuration = readBackendConfig(process.env);
  // Closed public entry pages do not need a session lookup, even with an auth cookie.
  if (configuration.status === "configured" && !isClosedEntry(request.nextUrl.pathname)) {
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
      // Refresh/verify, never trust getSession() data as proof of identity.
      await client.auth.getClaims();
    } catch {
      // Actual private readers independently fail closed; do not redirect in proxy and cause login loops.
    }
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
    "/auth/:path*",
    "/admin/:path*",
  ],
};
