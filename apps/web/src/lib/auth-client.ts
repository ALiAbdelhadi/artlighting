"use client";

import { createAuthClient } from "better-auth/react";
import { SIGNED_IN_HINT, SIGNED_IN_HINT_MAX_AGE } from "./auth-hint";

function hasSignedInHint(): boolean {
  return document.cookie.split("; ").some((cookie) => cookie.startsWith(`${SIGNED_IN_HINT}=`));
}

function writeSignedInHint(signedIn: boolean) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  const maxAge = signedIn ? SIGNED_IN_HINT_MAX_AGE : 0;
  document.cookie = `${SIGNED_IN_HINT}=1; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
}

/**
 * The session is asked for only when this browser may have one (see
 * lib/auth-hint.ts). Every page mounts useSession (the header, the cart,
 * each product card), so without this a signed-out visitor, and every bot
 * that runs scripts, cost one /api/auth/get-session function call per page
 * load. A signed-out answer is `null`, so that is what is returned here
 * without the request.
 */
const authFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, location.origin).pathname;

  if (path.endsWith("/get-session")) {
    if (!hasSignedInHint()) return Response.json(null);
    return fetch(input, init);
  }

  const response = await fetch(input, init);
  // A sign-in or sign-up made on the page (the login dialog) sets the session
  // cookie without a page request, so the proxy has not marked it yet, and
  // the session refetch that follows would be skipped.
  if (response.ok) {
    if (path.includes("/sign-out")) writeSignedInHint(false);
    else if (path.includes("/sign-in") || path.includes("/sign-up")) writeSignedInHint(true);
  }
  return response;
};

// No baseURL — Better Auth defaults to same-origin relative requests, which
// is correct in every environment (dev/staging/prod) without configuration.
// Hardcoding NEXT_PUBLIC_APP_URL here previously sent every environment's
// auth requests to the production domain, which the CSP also didn't allow.
export const authClient = createAuthClient({
  basePath: "/api/auth",
  fetchOptions: { customFetchImpl: authFetch },
  // The session is cookie-cached for 5 minutes anyway; refetching it every
  // time the tab regains focus was a function call per focus, per visitor.
  sessionOptions: { refetchOnWindowFocus: false },
});

export const { useSession, signIn, signUp, signOut } = authClient;
