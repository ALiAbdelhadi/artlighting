import { money } from "@repo/money";
import type { ProductFamily } from "@repo/catalog/families";
import type { ShopQuery } from "./shop-query";
import type { ShopCard } from "./shop.server";

/**
 * The shop's filtering, faceting, sorting and paging, as one pure function.
 *
 * It runs in two places over the same rows: on the server, to prerender each
 * landing page's first page of products, and in the browser, over the cached
 * catalogue index (lib/search-index.ts), for every brand, price, sort, search
 * and page a shopper picks. Nothing here may read the database, the request
 * or the clock, so both sides always agree about what a query shows.
 *
 * In memory over one list: at a few hundred products that is the simple and
 * fast choice; past roughly 20k the same interface should sit in front of a
 * search service instead.
 */

/** What the shop filters, facets and sorts on. */
export type ShopIndexRow = Pick<
  ShopCard,
  | "id"
  | "productId"
  | "productName"
  | "brand"
  | "sectionType"
  | "lightingTypeSlug"
  | "lightingTypeName"
  | "effectivePrice"
  | "discount"
  | "quantity"
  | "madeToOrder"
  | "featured"
  | "createdAt"
>;

export interface Facet {
  value: string;
  label: string;
  count: number;
}

/** How many cards a shop page shows before it asks for the next one. */
export const PER_PAGE = 24;

export interface ShopPage<Row> {
  /** This page of results, not the whole match. */
  products: Row[];
  total: number;
  page: number;
  pageCount: number;
  /** Across the whole catalogue, so the price slider never narrows itself. */
  priceBounds: { min: number; max: number };
  facets: { family: Facet[]; brand: Facet[]; type: Facet[]; sale: number };
}

/**
 * How directly a card can be bought: 0 = price shown and in stock, 1 = made
 * to order (price on request, a quote), 2 = sold out. Every "best first"
 * order puts the lower tier first, so a shopper meets prices and an add-to-bag
 * button before quote-only or unavailable products. Array sort is stable, so
 * within a tier the existing order (featured, then newest) is kept.
 */
export function buyTier(card: Pick<ShopCard, "quantity" | "madeToOrder">): number {
  if (card.quantity === 0) return 2;
  return card.madeToOrder ? 1 : 0;
}

/** One page of rows for a query, with the facet counts beside it. */
export function shopPage<Row extends ShopIndexRow>(
  all: Row[],
  query: ShopQuery,
  locale: string,
): ShopPage<Row> {
  const needle = query.q.toLocaleLowerCase(locale);
  const priceOf = (card: ShopIndexRow) => Number(card.effectivePrice);

  // Each test is named so a facet can ask "everything but me".
  const tests = {
    family: (c: ShopIndexRow) =>
      query.families.length === 0 ||
      query.families.includes(c.sectionType as ProductFamily),
    brand: (c: ShopIndexRow) =>
      query.brands.length === 0 || query.brands.includes(c.brand),
    type: (c: ShopIndexRow) =>
      query.types.length === 0 || query.types.includes(c.lightingTypeSlug),
    sale: (c: ShopIndexRow) =>
      !query.onSale || money(c.discount).greaterThan(0),
    price: (c: ShopIndexRow) =>
      (query.priceMin === null || priceOf(c) >= query.priceMin) &&
      (query.priceMax === null || priceOf(c) <= query.priceMax),
    text: (c: ShopIndexRow) =>
      !needle ||
      c.productName.toLocaleLowerCase(locale).includes(needle) ||
      c.productId.toLowerCase().includes(needle) ||
      (c.lightingTypeName ?? "").toLocaleLowerCase(locale).includes(needle),
  } as const;
  type TestName = keyof typeof tests;
  const passes = (card: ShopIndexRow, except?: TestName) =>
    (Object.keys(tests) as TestName[]).every(
      (name) => name === except || tests[name](card),
    );

  const matched = all.filter((card) => passes(card));

  // A facet's counts ignore its own selection, so ticking "chandelier" does
  // not make "indoor" read 0 — the standard reading, and the useful one.
  const tally = (
    except: TestName,
    key: (c: ShopIndexRow) => string,
    label: (c: ShopIndexRow) => string,
  ) => {
    const seen = new Map<string, Facet>();
    for (const card of all) {
      if (!passes(card, except)) continue;
      const value = key(card);
      const entry = seen.get(value) ?? { value, label: label(card), count: 0 };
      entry.count++;
      seen.set(value, entry);
    }
    return [...seen.values()].sort((a, b) => b.count - a.count);
  };

  const sorted = [...matched].sort((a, b) => {
    switch (query.sort) {
      case "price-asc":
        return priceOf(a) - priceOf(b);
      case "price-desc":
        return priceOf(b) - priceOf(a);
      case "discount":
        return Number(b.discount) - Number(a.discount);
      case "newest":
        return b.createdAt.localeCompare(a.createdAt);
      default:
        // Buyable before quote-only and sold out, then the admin's featured
        // flag; the list already arrives in the catalogue's order.
        return (
          buyTier(a) - buyTier(b) || Number(b.featured) - Number(a.featured)
        );
    }
  });

  const prices = all.map(priceOf);
  // 117 cards at once is 117 images the browser has to lay out before the
  // first of them is useful. The page is part of the URL, so the back button
  // and a shared link both follow it.
  const pageCount = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
  const page = Math.min(query.page, pageCount);
  return {
    products: sorted.slice((page - 1) * PER_PAGE, page * PER_PAGE),
    total: sorted.length,
    page,
    pageCount,
    // Not Math.min(...prices, 0): the 0 was meant to guard an empty list and
    // instead made the lower bound 0 every time.
    priceBounds: prices.length
      ? {
          min: Math.floor(Math.min(...prices)),
          max: Math.ceil(Math.max(...prices)),
        }
      : { min: 0, max: 0 },
    facets: {
      family: tally(
        "family",
        (c) => c.sectionType,
        (c) => c.sectionType,
      ),
      brand: tally(
        "brand",
        (c) => c.brand,
        (c) => c.brand,
      ),
      type: tally(
        "type",
        (c) => c.lightingTypeSlug,
        (c) => c.lightingTypeName ?? c.lightingTypeSlug,
      ),
      sale: all.filter(
        (card) => passes(card, "sale") && money(card.discount).greaterThan(0),
      ).length,
    },
  };
}
