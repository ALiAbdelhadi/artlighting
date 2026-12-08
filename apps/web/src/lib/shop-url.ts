import { familySlug, type ProductFamily } from "@repo/catalog/families";
import { normalizeShopParams, parseShopQuery, shopLanding } from "./shop-query";

/**
 * Shop URLs: from a selection to its address and back.
 *
 * One family, and one described lighting type in it, are path segments
 * (/products/indoor/linear): those pages are prerendered. Everything else
 * (brand, sale, price, more families or types, sort, search, page) is a
 * query string the browser applies over the catalogue index, so the address
 * is still shareable and the back button still undoes a filter. This is the
 * one place that knows how a selection becomes a URL, so a chip, a facet,
 * the sort select and a link in the header cannot disagree about it.
 */

export type ShopParams = Record<string, string | string[] | undefined>;

const LIST_KEYS = new Set(["family", "brand", "type"]);

function toMap(params: ShopParams): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const [key, raw] of Object.entries(params)) {
    if (raw === undefined) continue;
    const values = ([] as string[]).concat(raw).flatMap((v) => v.split(",")).filter(Boolean);
    if (values.length) map.set(key, values);
  }
  return map;
}

/** Narrowing the list invalidates the page number that went with the old one. */
function resetPage(map: Map<string, string[]>): Map<string, string[]> {
  map.delete("page");
  return map;
}

function toHref(map: Map<string, string[]>): string {
  const params: ShopParams = {};
  for (const [key, values] of map) {
    if (values.length) params[key] = LIST_KEYS.has(key) ? values.join(",") : values[0];
  }
  return shopHref(params);
}

/**
 * The one address of a selection, without the locale: its landing page's
 * path, then whatever the path does not say as a query string.
 */
export function shopHref(params: ShopParams): string {
  const rest = normalizeShopParams(params);
  const { family, type } = shopLanding(parseShopQuery(rest));
  let path = "/products";
  if (family) {
    path += `/${familySlug(family)}`;
    delete rest.family;
  }
  if (type) {
    path += `/${type.id}`;
    delete rest.type;
  }
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(rest)) search.set(key, String(value));
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * A family's landing page, or one lighting type in it: that type's own page
 * when it has one, the family's page filtered to it otherwise. For links
 * from outside the shop (the header, the footer, a product page).
 */
export function familyHref(family: ProductFamily, type?: string): string {
  return shopHref({ family: familySlug(family), type });
}

/**
 * The selection a shop address stands for: the family and type in its path
 * joined with whatever its query string adds. `href` has no locale:
 * "/products/indoor?brand=balcom". Keys that are not the shop's are kept as
 * they came; normalizeShopParams drops them.
 */
export function shopParams(href: string): ShopParams {
  const [path = "", search = ""] = href.split("?");
  const [, , family, type] = path.split("/");
  // No prototype: ?constructor=1 or ?__proto__=1 must find nothing there.
  const params: Record<string, string[]> = Object.create(null);
  new URLSearchParams(search).forEach((value, key) => (params[key] ??= []).push(value));
  if (family) (params.family ??= []).push(family);
  if (type) (params.type ??= []).push(type);
  return params;
}

/** Adds the value if absent, removes it if present. */
export function toggleParam(params: ShopParams, key: string, value: string): string {
  const map = toMap(params);
  const current = map.get(key) ?? [];
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  map.set(key, next);
  return toHref(resetPage(map));
}

export function setParam(params: ShopParams, key: string, value: string | null): string {
  const map = toMap(params);
  if (value === null || value === "") map.delete(key);
  else map.set(key, [value]);
  return toHref(key === "page" ? map : resetPage(map));
}

/** Drops several keys at once — a price range is two, and removing one of them is half a chip. */
export function removeParams(params: ShopParams, keys: string[]): string {
  const map = toMap(params);
  for (const key of keys) map.delete(key);
  return toHref(resetPage(map));
}

export function clearFilters(params: ShopParams): string {
  // The sort and the search survive "clear filters" — they are not filters.
  const map = toMap(params);
  for (const key of [...map.keys()]) if (key !== "sort" && key !== "q") map.delete(key);
  return toHref(resetPage(map));
}
