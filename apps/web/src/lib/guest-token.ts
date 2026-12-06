import "server-only";
import { cookies } from "next/headers";

/**
 * Per-browser token that owns anonymous configurations.
 *
 * Configuration ids are cuids: timestamp + sequential counter + per-process
 * constant + a random tail, so they leak creation order and are not a
 * credential. This token is random, httpOnly and never leaves the cookie, so
 * it is what decides who may change or claim a configuration that has no
 * customer attached yet.
 *
 * The cookie is issued only when a guest first creates something it must
 * own (ensureGuestToken, from the server action that creates the row), not
 * on every visit. Pages only read it, and a visitor without one simply has
 * nothing of theirs to show. Issuing it on every first request put the
 * proxy in front of every cookieless request (each one a billed function
 * run), so crawlers and bots, which never keep cookies, could not be served
 * the prerendered pages from the CDN.
 */
export const GUEST_COOKIE = "guest_id";

const GUEST_TOKEN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function readGuestToken(): Promise<string | null> {
  return (await cookies()).get(GUEST_COOKIE)?.value ?? null;
}

/**
 * The browser's guest token, issued now if it has none (or one that is not
 * ours). Cookies can only be set from a server action or route handler, so
 * call this there, never while rendering.
 */
export async function ensureGuestToken(): Promise<string> {
  const jar = await cookies();
  const current = jar.get(GUEST_COOKIE)?.value;
  if (current && GUEST_TOKEN.test(current)) return current;

  const token = crypto.randomUUID();
  jar.set(GUEST_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return token;
}

/**
 * Who may read or change this configuration:
 * - a row with a customer belongs to that customer;
 * - a row without one belongs to the browser whose token created it;
 * - a row with neither (created before this existed) is read-only, so a
 *   stranger can't adopt it by guessing the id.
 */
export function ownsConfiguration(
  row: { userId: string | null; guestToken: string | null },
  viewer: { userId: string | null; guestToken: string | null },
): boolean {
  if (row.userId) return Boolean(viewer.userId) && row.userId === viewer.userId;
  if (row.guestToken) return Boolean(viewer.guestToken) && row.guestToken === viewer.guestToken;
  return false;
}

/**
 * Strips the guest token before a configuration is sent to the browser.
 * The token lives in an httpOnly cookie precisely so page scripts can't read
 * it; echoing it back in JSON would undo that.
 */
export function publicConfiguration<T extends { guestToken?: string | null }>(
  configuration: T,
): Omit<T, "guestToken"> {
  const { guestToken: _guestToken, ...rest } = configuration;
  return rest;
}
