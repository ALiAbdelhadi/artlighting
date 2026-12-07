import { familyFromSlug, familySlug, productFamilies } from "@repo/catalog/families";
import { LIGHTING_TYPES } from "@/content/lighting-types";
import { isShelfQuery, normalizeShopParams, parseShopQuery, SHOP_BRANDS } from "./shop-query";
import type { ShopParams } from "./shop-url";

/**
 * The finite shelves of the shop as path segments.
 *
 * /products reads its filters from the query string, and a page that reads
 * the query string is rendered by a function on every request, however well
 * its contents are cached. The shelves (the whole shop, one family, one
 * lighting type — each for one brand or all, with any sort, on sale or not,
 * and its first MAX_SHELF_PAGE pages) are a fixed list, so each also exists as a page at
 * /products/shelf/<key>, and the proxy serves that page for a direct
 * request to the matching /products URL. A request for a shelf then costs
 * what a static page costs, whoever sends it and however often.
 *
 * The landing shelves (first page, default sort, no sale toggle, no brand)
 * are prerendered at build; their brand, sort, sale and page variants are
 * rendered on their first visit and cached from then on. Every other
 * combination of filters (a search, a price range, both brands, several
 * families or types) still renders per request.
 */
export const SHELF_SEGMENT = "shelf";

const WHOLE_SHOP = "all";
const SEPARATOR = "--";
/** Between a shelf and its options: `indoor--linear~balcom~sale~price-asc~p2`. */
const OPTION = "~";
const SALE = "sale";
const PAGE = /^p(\d+)$/;

/** Every landing shelf key, for generateStaticParams. */
export function shelfKeys(): string[] {
  return [
    WHOLE_SHOP,
    ...productFamilies.map(familySlug),
    ...LIGHTING_TYPES.map((type) => `${familySlug(type.family)}${SEPARATOR}${type.id}`),
  ];
}

/** The shelf a shop URL's query lands on, or null when it is not a shelf. */
export function shelfKeyFor(params: ShopParams): string | null {
  const query = parseShopQuery(normalizeShopParams(params));
  if (!isShelfQuery(query)) return null;
  const family = query.families[0];
  const type = query.types[0];
  let base: string;
  if (family) base = type ? `${familySlug(family)}${SEPARATOR}${type}` : familySlug(family);
  else if (!type) base = WHOLE_SHOP;
  else return null;
  return [
    base,
    ...query.brands,
    ...(query.onSale ? [SALE] : []),
    ...(query.sort !== "featured" ? [query.sort] : []),
    ...(query.page > 1 ? [`p${query.page}`] : []),
  ].join(OPTION);
}

/** The shop query a shelf key stands for, or null for a key that is not a shelf. */
export function shelfParams(key: string): ShopParams | null {
  const [shelf = "", ...options] = key.split(OPTION);
  const params: ShopParams = {};
  if (shelf !== WHOLE_SHOP) {
    const [slug, type, ...rest] = shelf.split(SEPARATOR);
    if (rest.length > 0 || !familyFromSlug(slug)) return null;
    params.family = slug;
    if (type) params.type = type;
  }
  for (const option of options) {
    const page = PAGE.exec(option);
    if (option === SALE) params.sale = "1";
    else if ((SHOP_BRANDS as readonly string[]).includes(option)) params.brand = option;
    else if (page) params.page = page[1];
    else params.sort = option;
  }
  // Round-trips only for a real shelf in its one spelling: an unknown type
  // or sort, a page past the cap or a default written out is not a key.
  return shelfKeyFor(params) === key ? params : null;
}
