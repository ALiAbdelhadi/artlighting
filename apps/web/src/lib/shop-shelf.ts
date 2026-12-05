import { familyFromSlug, familySlug, productFamilies } from "@repo/catalog/families";
import { LIGHTING_TYPES } from "@/content/lighting-types";
import { isCacheableShopQuery, normalizeShopParams, parseShopQuery } from "./shop-query";
import type { ShopParams } from "./shop-url";

/**
 * The finite landing shelves of the shop as path segments.
 *
 * /products reads its filters from the query string, and a page that reads
 * the query string is rendered by a function on every request, however well
 * its contents are cached. The landing shelves (the whole shop, one family,
 * one lighting type) are a short fixed list, so each also exists as a
 * prerendered page at /products/shelf/<key>, and the proxy serves that page
 * for a direct request to the matching /products URL. A request for a shelf
 * then costs what a static page costs, whoever sends it and however often.
 *
 * Every other combination of filters still renders per request.
 */
export const SHELF_SEGMENT = "shelf";

const WHOLE_SHOP = "all";
const SEPARATOR = "--";

/** Every shelf key, for generateStaticParams. */
export function shelfKeys(): string[] {
  return [
    WHOLE_SHOP,
    ...productFamilies.map(familySlug),
    ...LIGHTING_TYPES.map((type) => `${familySlug(type.family)}${SEPARATOR}${type.id}`),
  ];
}

/** The shelf a shop URL's query lands on, or null when it is not a landing shelf. */
export function shelfKeyFor(params: ShopParams): string | null {
  const query = parseShopQuery(normalizeShopParams(params));
  if (!isCacheableShopQuery(query)) return null;
  const family = query.families[0];
  if (!family) return query.types.length === 0 ? WHOLE_SHOP : null;
  const type = query.types[0];
  return type ? `${familySlug(family)}${SEPARATOR}${type}` : familySlug(family);
}

/** The shop query a shelf key stands for, or null for a key that is not a shelf. */
export function shelfParams(key: string): ShopParams | null {
  if (key === WHOLE_SHOP) return {};
  const [slug, type, ...rest] = key.split(SEPARATOR);
  if (rest.length > 0 || !familyFromSlug(slug)) return null;
  const params: ShopParams = type ? { family: slug, type } : { family: slug };
  // Round-trips only for a real shelf: an unknown type is not cacheable.
  return shelfKeyFor(params) === key ? params : null;
}
