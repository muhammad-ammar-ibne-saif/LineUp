import { NextResponse, type NextRequest } from "next/server";
import { apiUrl } from "./lib/api-url";

const PUBLIC = /^\/(sign-in|forgot-password|reset-password|invite)(\/|$)/;

/** Passes API calls on, adds the security policy, and sends people without a session cookie to sign in. The API decides real access. */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // The browser only talks to this origin, so session cookies stay first-party.
  if (pathname.startsWith("/api/")) return NextResponse.rewrite(apiUrl(pathname + search));

  const hasSession = request.cookies.getAll().some(({ name }) => name.endsWith("callcenter.session_token"));
  if (!hasSession && !PUBLIC.test(pathname)) {
    const signIn = new URL("/sign-in", request.url);
    if (pathname !== "/") signIn.searchParams.set("next", pathname + search);
    return NextResponse.redirect(signIn);
  }

  const development = process.env.NODE_ENV === "development";
  const nonce = btoa(crypto.randomUUID());
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${development ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data:",
    `connect-src 'self'${development ? " ws:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", policy);
  return response;
}

export const config = { matcher: "/((?!_next/static|_next/image|icon.svg).*)" };
