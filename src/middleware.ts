import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Optimistic route gate for signed-in pages. It only decides whether to show the login page
 * first; it is NOT the security boundary and never can be:
 *
 * - The JWT is signed by the backend, and this app does not (and should not) hold the signing
 *   secret, so a token can be decoded here but not verified.
 * - When the API is called cross-origin, the backend's httpOnly cookies are not visible to this
 *   origin at all, so only the `user` hint cookie is available.
 *
 * Real protection: every API call is authorised by the backend, and protected pages render
 * through RoleProtectedRoute, which waits for AppInitializer to confirm the session with
 * /auth/customer/me. A forged cookie therefore only gets an empty page shell that is logged out
 * on the first API call.
 */

const ACCESS_TOKEN_COOKIES = ['cloth_customer_access', 'cloth_admin_access', 'accessToken'];
const REFRESH_TOKEN_COOKIES = ['cloth_customer_refresh', 'cloth_admin_refresh', 'refreshToken'];
const CLOCK_SKEW_SECONDS = 30;

type TokenHint = 'valid' | 'expired' | 'none';

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded));
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/** Reads the access-token cookie (only visible when the API is proxied through this origin). */
function accessTokenHint(request: NextRequest): TokenHint {
  for (const name of ACCESS_TOKEN_COOKIES) {
    const token = request.cookies.get(name)?.value;
    if (!token) continue;
    const payload = decodeJwtPayload(token);
    if (!payload || (typeof payload.sub !== 'string' && typeof payload.id !== 'string')) return 'none';
    const exp = typeof payload.exp === 'number' ? payload.exp : 0;
    return exp > Date.now() / 1000 - CLOCK_SKEW_SECONDS ? 'valid' : 'expired';
  }
  return 'none';
}

/** The `user` cookie is written by the app after the backend confirmed the session. A hint only. */
function hasUserHint(request: NextRequest): boolean {
  const raw = request.cookies.get('user')?.value;
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw.startsWith('%') ? decodeURIComponent(raw) : raw);
    return Boolean(parsed && typeof parsed === 'object' && (parsed.id || parsed._id));
  } catch {
    return false;
  }
}

export function middleware(request: NextRequest) {
  const tokenHint = accessTokenHint(request);
  const hasRefreshCookie = REFRESH_TOKEN_COOKIES.some((name) => Boolean(request.cookies.get(name)?.value));

  const looksSignedIn =
    tokenHint === 'valid' ||
    // An expired access token is fine while a refresh cookie exists; the client rotates it.
    (tokenHint === 'expired' && hasRefreshCookie) ||
    // Cross-origin API: auth cookies live on the API domain, so fall back to the hint cookie.
    (tokenHint === 'none' && hasUserHint(request));

  if (looksSignedIn) return NextResponse.next();

  const loginUrl = new URL('/login', request.url);
  loginUrl.searchParams.set('from', request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    '/customer-dashboard',
    '/customer-dashboard/:path*',
    '/wallet',
    '/wallet/:path*',
    '/chat',
    '/chat/:path*',
  ],
};
