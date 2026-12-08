import { familySlug, productFamilies } from "@repo/catalog/families";
import { LIGHTING_TYPES } from "@/content/lighting-types";

/**
 * The shop's landing pages: the whole shop, each family, and each described
 * lighting type. The finite set of shop pages that exist as prerendered
 * routes (app/.../products/[[...path]]), are worth indexing, and are
 * published in the sitemap. Every other view of the shop is one of these
 * plus a query string the browser applies.
 *
 * The proxy's matcher (src/proxy.ts) and the redirects in next.config.ts
 * spell the same paths out as literals; shop-crawl.test.ts keeps them in step.
 */
export const SHOP_LANDING_PATHS = [
  "/products",
  ...productFamilies.map((family) => `/products/${familySlug(family)}`),
  ...LIGHTING_TYPES.map((type) => `/products/${familySlug(type.family)}/${type.id}`),
];

/**
 * The addresses the landing pages had while they were query strings
 * (/products?family=indoor&type=linear), each followed by where
 * next.config.ts redirects it: the landing's path with that query string
 * still attached, since a redirect cannot drop it. Search engines hold the
 * first form; robots.ts lets them fetch both, or they never see the
 * redirect.
 */
export const LEGACY_SHOP_URLS = SHOP_LANDING_PATHS.slice(1).flatMap((path) => {
  const [family, type] = path.split("/").slice(2);
  const query = type ? `family=${family}&type=${type}` : `family=${family}`;
  return [`/products?${query}`, `${path}?${query}`];
});

const landingPaths = new Set(SHOP_LANDING_PATHS);

/** True for a landing page's own path (no locale, no query string). */
export function isShopLanding(path: string): boolean {
  return landingPaths.has(path);
}
