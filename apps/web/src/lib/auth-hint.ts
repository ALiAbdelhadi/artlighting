/**
 * A readable marker that this browser has a session cookie.
 *
 * The session cookies themselves are httpOnly, so the page cannot tell a
 * signed-out visitor from a signed-in one without asking the server, and
 * asking is a function call on every page load of every visitor, crawlers
 * and bots included. This cookie carries no identity and grants nothing:
 * it only says whether asking is worth it. The server never trusts it.
 *
 * It is kept in step in two places: the proxy (src/proxy.ts) sets or clears
 * it on a page request from whether the real session cookie is there, and
 * the auth client (lib/auth-client.ts) sets or clears it after a sign-in,
 * sign-up or sign-out made without leaving the page.
 */
export const SIGNED_IN_HINT = "signed_in";

/** As long as a session can last; the proxy clears it sooner when the session is gone. */
export const SIGNED_IN_HINT_MAX_AGE = 60 * 60 * 24 * 30;
