import { NextResponse, type NextRequest } from "next/server";
import createIntlMiddleware from "next-intl/middleware";
import { GUEST_COOKIE } from "./lib/guest-token";
import { routing } from "./i18n/routing";
import { familyFromSlug, familySlug } from "@repo/catalog/families";
import { isKnownPath, legacyTarget } from "./lib/known-routes";
import { getSessionCookie } from "better-auth/cookies";
import { SIGNED_IN_HINT, SIGNED_IN_HINT_MAX_AGE } from "./lib/auth-hint";
import { SHELF_SEGMENT, shelfKeyFor } from "./lib/shop-shelf";

// Create intl middleware instance
const intlMiddleware = createIntlMiddleware(routing);

export default function middleware(req: NextRequest) {
  const response = intlMiddleware(req);

  // A landing shelf of the shop is served from its prerendered page (see
  // lib/shop-shelf.ts).
  const shelf = shelfPath(req);
  if (shelf && !isRedirect(response)) {
    const rewritten = NextResponse.rewrite(new URL(shelf, req.nextUrl.origin));
    response.headers.forEach((value, key) => {
      if (key !== "x-middleware-next") rewritten.headers.set(key, value);
    });
    return withCookies(req, rewritten);
  }

  // The retired category funnel. The pages under it redirect too, but a
  // loading.tsx above them means the response has already started
  // streaming by the time they run, so the hop lands as a 200 with a
  // client-side redirect in the body — right for a visitor, wrong for a
  // crawler following a link that moved. Here it is a real 308.
  const moved =
    shopUrl(req.nextUrl.pathname) ??
    legacyUrl(req.nextUrl.pathname) ??
    lowercaseProductUrl(req.nextUrl.pathname, req.nextUrl.search);
  if (moved && !isRedirect(response)) {
    const url = new URL(moved, req.nextUrl.origin);
    return withCookies(req, NextResponse.redirect(url, 308));
  }

  // A path that is not a page gets the prerendered 404 page and the status,
  // instead of a function rendering the catch-all route for it. The headers
  // next-intl decided are kept: a bare rewrite skipped them, and the locale
  // they pass downstream went with it, so an Arabic 404 came back in English.
  const missing = missingPath(req.nextUrl.pathname);
  if (missing && !isRedirect(response)) {
    const notFound = NextResponse.rewrite(new URL(missing, req.nextUrl.origin), { status: 404 });
    response.headers.forEach((value, key) => {
      if (key !== "x-middleware-next") notFound.headers.set(key, value);
    });
    return withCookies(req, notFound);
  }

  return withCookies(req, response);
}

/**
 * A product page's URL in lower case, when it was asked for in any other
 * case, or null.
 *
 * Product codes are stored in lower case and looked up exactly, so a link
 * written the way the code is printed (JY-317-5W) found nothing. One
 * permanent redirect also keeps each product at a single URL.
 */
function lowercaseProductUrl(pathname: string, search: string): string | null {
  const parsed = localeSegments(pathname);
  if (!parsed || parsed.segments[0] !== "category" || parsed.segments.length !== 5) return null;
  const path = parsed.segments.join("/");
  const lower = path.toLowerCase();
  return lower === path ? null : `/${parsed.locale}/${lower}${search}`;
}

/** The prerendered 404 page (app/[locale]/missing). */
const MISSING_SEGMENT = "missing";

/** The 404 page for a path under a locale that cannot be a page, or null. */
function missingPath(pathname: string): string | null {
  const parsed = localeSegments(pathname);
  if (!parsed) return null;
  const unknown =
    unknownFamily(pathname) ||
    !isKnownPath(parsed.segments) ||
    malformedProductPath(parsed.segments) ||
    malformedPreviewPath(parsed.segments);
  return unknown ? `/${parsed.locale}/${MISSING_SEGMENT}` : null;
}

/** What a lighting type or a product code in a URL can look like. */
const PRODUCT_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * True for a path under /category that cannot be a product page: a brand
 * other than the two, anything deeper than a product, or a type or code
 * with characters no product has.
 *
 * Whether the product exists still takes the database, in the page. This
 * only turns away what cannot exist, before a function renders it.
 */
function malformedProductPath(segments: string[]): boolean {
  const [category, brand, , type, product, ...deeper] = segments;
  if (category !== "category" || !brand) return false;
  if (brand !== "balcom" && brand !== "mister-led") return true;
  if (deeper.length > 0) return true;
  return product !== undefined && !(PRODUCT_SEGMENT.test(type ?? "") && PRODUCT_SEGMENT.test(product));
}

/**
 * True for a path under /preview that cannot be the review step of an
 * order: it is /preview/<product code> and nothing else. The page reads the
 * database for whatever code it is given, so what cannot be a code is
 * turned away here.
 */
function malformedPreviewPath(segments: string[]): boolean {
  const [page, product, ...deeper] = segments;
  if (page !== "preview") return false;
  return deeper.length > 0 || !PRODUCT_SEGMENT.test(product ?? "");
}

/**
 * The prerendered shelf for a request to /<locale>/products, or null:
 * another page, or a filter combination that is not a landing shelf.
 */
function shelfPath(req: NextRequest): string | null {
  if (req.method !== "GET") return null;
  const parsed = localeSegments(req.nextUrl.pathname);
  if (!parsed || parsed.segments.length !== 1 || parsed.segments[0] !== "products") return null;
  const params: Record<string, string[]> = {};
  req.nextUrl.searchParams.forEach((value, key) => (params[key] ??= []).push(value));
  const key = shelfKeyFor(params);
  return key ? `/${parsed.locale}/products/${SHELF_SEGMENT}/${key}` : null;
}

function withCookies(req: NextRequest, response: NextResponse): NextResponse {
  return withSignedInHint(req, withGuestToken(req, response));
}

/**
 * Keeps the readable signed-in marker in step with the httpOnly session
 * cookie (see lib/auth-hint.ts). A response is touched only when the two
 * disagree, so a visitor with neither gets no cookie from this.
 */
function withSignedInHint(req: NextRequest, response: NextResponse): NextResponse {
  const hasSession = getSessionCookie(req) !== null;
  if (hasSession === req.cookies.has(SIGNED_IN_HINT)) return response;

  if (hasSession) {
    response.cookies.set(SIGNED_IN_HINT, "1", {
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: SIGNED_IN_HINT_MAX_AGE,
    });
  } else {
    response.cookies.delete(SIGNED_IN_HINT);
  }
  return response;
}

/** next-intl sends a locale-less URL to its prefixed form; leave that alone. */
function isRedirect(response: NextResponse): boolean {
  return response.status >= 300 && response.status < 400;
}

/**
 * Where a retired listing URL now lives, or null when the path is not one.
 *
 * /category, /category/<brand>, /category/<brand>/<section> and
 * /category/<brand>/<section>/<type> were four levels of a funnel the shop
 * page replaced; a product under them keeps its own URL and is left alone.
 */
function shopUrl(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  const [locale, category, brand, section, type, product] = parts;
  if (category !== "category" || !routing.locales.includes(locale as never)) return null;
  // Five segments after the locale is a product page, not a listing.
  if (product) return null;

  const shop = `/${locale}/products`;
  if (!brand) return shop;
  if (brand !== "balcom" && brand !== "mister-led") return null;

  const query = new URLSearchParams({ brand });
  if (section) {
    const family = familyFromSlug(section);
    // An unknown section is a 404, handled below, not a redirect.
    if (!family) return null;
    query.set("family", familySlug(family));
    if (type) query.set("type", type.toLowerCase());
  }
  return `${shop}?${query.toString()}`;
}

/**
 * True for /<locale>/category/<brand>/<section> where the section is not one
 * of the three families.
 *
 * The page checks this too and calls notFound(), but by then the response has
 * started streaming (there is a loading.tsx above it), and a status cannot be
 * changed once the headers are out — so the route answers 200 with a 404 body.
 * Next injects `noindex` there, which is what keeps it out of search, but the
 * status is still wrong for logs and analytics. Setting it here, before the
 * stream, is what the framework recommends for a check this cheap: this one is
 * string comparison against three values, no database.
 */
function unknownFamily(pathname: string): boolean {
  const [, category, , section] = pathname.split("/").filter(Boolean);
  if (category !== "category" || !section) return false;
  return familyFromSlug(section) === null;
}

/** The locale and the segments after it, or null for a path without a locale. */
function localeSegments(pathname: string): { locale: string; segments: string[] } | null {
  const [locale, ...segments] = pathname.split("/").filter(Boolean);
  if (!locale || !routing.locales.includes(locale as never)) return null;
  return { locale, segments };
}

/** A URL an earlier version of the site published, now permanently elsewhere. */
function legacyUrl(pathname: string): string | null {
  const parsed = localeSegments(pathname);
  if (!parsed) return null;
  const target = legacyTarget(parsed.segments);
  if (target === null) return null;
  return `/${parsed.locale}${target === "/" ? "" : target}`;
}

/**
 * Issues the anonymous-visitor token that owns guest configurations. It is
 * set here because server components can read cookies but cannot set them,
 * and configurations are created while rendering a product page.
 */
function withGuestToken(req: NextRequest, response: NextResponse): NextResponse {
  if (req.cookies.has(GUEST_COOKIE)) return response;

  response.cookies.set(GUEST_COOKIE, crypto.randomUUID(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}

/**
 * Every run of this proxy is a billed function invocation, so it only runs
 * where it does something.
 *
 * - /api is left out: it lives outside [locale], and the guest cookie its
 *   routes read was already set by the page that calls them.
 * - Router prefetches and server-action POSTs are left out: they come from
 *   a page this proxy already handled (locale prefix, redirects and guest
 *   cookie are in place), and a page full of product cards prefetches dozens
 *   of links.
 * - A prerendered page under a locale (the home page, the content pages, a
 *   well-formed product URL) is left out when the browser already carries
 *   what the proxy would give it. For such a path the function above
 *   redirects and rewrites nothing; all it can do is set a cookie. So it
 *   runs there only when one is due: the guest cookie is missing, the
 *   signed-in marker disagrees with the session cookie, or next-intl would
 *   write its locale cookie (the rules of its syncCookie, entry by entry
 *   below). The locale of a render does not come from here: i18n/request.ts
 *   reads it from the [locale] segment.
 *
 * Next reads this at build time, so everything is a literal: the cookie
 * names are GUEST_COOKIE, SIGNED_IN_HINT, Better Auth's session cookie
 * (plain and __Secure-) and next-intl's NEXT_LOCALE. The list of
 * prerendered paths fails safe: a page missing from it still goes through
 * the proxy, as every page did before.
 */
export const config = {
  matcher: [
    // Everything that is not one of the prerendered paths: always. A product
    // path is skipped only in lower case; any other case comes through here
    // to be redirected (lowercaseProductUrl).
    {
      source: "/((?!api|trpc|_next|_vercel|.*\\..*|(?:en|ar)(?:/(?:about-us|blog|contact-us|faqs|privacy|returns|services|shipping|terms|warranty|all-projects|applications|lighting-guide|new-collection)|/category/(?:balcom|mister-led)/(?:indoor|outdoor|chandelier)/[a-z0-9_-]{1,64}/[a-z0-9_-]{1,64})?$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
      ],
    },
    // Any page, first visit: the guest cookie.
    {
      source: "/((?!api|trpc|_next|_vercel|.*\\..*).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
        { type: "cookie", key: "guest_id" },
      ],
    },
    // Any page: a session cookie without the signed-in marker, or the reverse.
    {
      source: "/((?!api|trpc|_next|_vercel|.*\\..*).*)",
      has: [{ type: "cookie", key: "__Secure-better-auth.session_token" }],
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
        { type: "cookie", key: "signed_in" },
      ],
    },
    {
      source: "/((?!api|trpc|_next|_vercel|.*\\..*).*)",
      has: [{ type: "cookie", key: "better-auth.session_token" }],
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
        { type: "cookie", key: "signed_in" },
      ],
    },
    {
      source: "/((?!api|trpc|_next|_vercel|.*\\..*).*)",
      has: [{ type: "cookie", key: "signed_in" }],
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
        { type: "cookie", key: "__Secure-better-auth.session_token" },
        { type: "cookie", key: "better-auth.session_token" },
      ],
    },
    // The locale cookie names the other language.
    {
      source: "/(en(?:/[^.]*)?)",
      has: [{ type: "cookie", key: "NEXT_LOCALE", value: "ar" }],
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
      ],
    },
    {
      source: "/(ar(?:/[^.]*)?)",
      has: [{ type: "cookie", key: "NEXT_LOCALE", value: "en" }],
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
      ],
    },
    // No locale cookie, and the browser's languages may point to the other
    // one: next-intl writes the cookie then. Wider than its own negotiation
    // on purpose; an extra run costs one invocation, a missed one a cookie.
    {
      source: "/(en(?:/[^.]*)?)",
      has: [{ type: "header", key: "accept-language", value: ".*ar.*" }],
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
        { type: "cookie", key: "NEXT_LOCALE" },
      ],
    },
    {
      source: "/(ar(?:/[^.]*)?)",
      has: [{ type: "header", key: "accept-language", value: "(?!ar).*" }],
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
        { type: "cookie", key: "NEXT_LOCALE" },
      ],
    },
    {
      source: "/(ar(?:/[^.]*)?)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
        { type: "cookie", key: "NEXT_LOCALE" },
        { type: "header", key: "accept-language" },
      ],
    },
  ],
};
