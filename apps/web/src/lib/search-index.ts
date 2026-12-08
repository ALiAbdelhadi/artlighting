import { familiesMatching } from "@repo/catalog/families";
import { MIN_SEARCH_LENGTH, SEARCH_SHOWN } from "@/actions/search-limits";
import type { ShopCard } from "@/lib/shop.server";

/**
 * A card as /api/search-index publishes it: everything a ProductCard reads,
 * and what the shop filters, facets and sorts on (lib/shop-filter.ts).
 */
export type IndexCard = ShopCard;

/**
 * Cards show stock only at or below 5 (product-card.tsx, LOW_STOCK), so a
 * higher count is published as 6: the same card, without listing the exact
 * inventory of every product in a public file or a page's HTML.
 */
const SHOWN_STOCK_CAP = 6;

/** One card as sent to the browser: stock capped. */
export function publishedCard(card: ShopCard): IndexCard {
  return typeof card.quantity === "number" && card.quantity > SHOWN_STOCK_CAP
    ? { ...card, quantity: SHOWN_STOCK_CAP }
    : card;
}

/**
 * The catalogue in the browser: the shop's filters, the header search and
 * the recently-viewed rail read the cards from /api/search-index/<locale>,
 * a prerendered, CDN-cached response, instead of asking a function each time.
 *
 * Fetched once per locale on first need and kept in memory. A tab left
 * open refetches after INDEX_TTL, so its prices and stock do not drift far
 * from what the shop pages show.
 */
const INDEX_TTL = 10 * 60 * 1000;

/** A request that hangs is a failed one: the shop shows "try again" instead of a skeleton forever. */
const INDEX_TIMEOUT = 15 * 1000;

interface IndexEntry {
  at: number;
  cards: Promise<IndexCard[]>;
  /** The same cards once they have arrived, for a synchronous read. */
  ready?: IndexCard[];
}

const loaded = new Map<string, IndexEntry>();

const indexLocale = (locale: string) => (locale === "ar" ? "ar" : "en");

/** The cards, if they are already in memory and fresh — no waiting. */
export function peekCatalogueIndex(locale: string): IndexCard[] | undefined {
  const entry = loaded.get(indexLocale(locale));
  return entry && Date.now() - entry.at < INDEX_TTL ? entry.ready : undefined;
}

export function loadCatalogueIndex(locale: string): Promise<IndexCard[]> {
  const key = indexLocale(locale);
  const entry = loaded.get(key);
  if (entry && Date.now() - entry.at < INDEX_TTL) return entry.cards;

  // A refresh that fails falls back to the cards already in memory, so a
  // network blip does not turn a working search into "no results".
  const previous = entry?.ready;
  const next: IndexEntry = {
    at: Date.now(),
    ready: previous,
    cards: fetch(`/api/search-index/${key}`, { signal: AbortSignal.timeout(INDEX_TIMEOUT) })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Search index: ${response.status}`);
        const cards: unknown = await response.json();
        if (!Array.isArray(cards)) throw new Error("Search index: not a list");
        next.ready = cards as IndexCard[];
        return next.ready;
      })
      .catch((error: unknown) => {
        // Not kept as fresh: the next focus or view tries again.
        if (loaded.get(key) === next) loaded.delete(key);
        if (previous) {
          loaded.set(key, { at: 0, cards: Promise.resolve(previous), ready: previous });
          return previous;
        }
        throw error;
      }),
  };
  loaded.set(key, next);
  return next.cards;
}

/** What one dropdown row renders — not the whole card. */
export interface SearchHit {
  productId: string;
  productName: string;
  brand: string;
  /** Serialized money (see @repo/money). */
  price: string;
  discount: string;
  /** Priced on request: the row shows that instead of a figure. */
  madeToOrder: boolean;
  image: string | null;
  sectionType: ShopCard["sectionType"];
  spotlightType: string;
  /** The lighting type's name in this locale, for the row's subtitle. */
  typeName: string | null;
}

export interface SearchResult {
  hits: SearchHit[];
  /** The real number of matches, for "view all". */
  total: number;
}

export const EMPTY_SEARCH: SearchResult = { hits: [], total: 0 };

/**
 * The header's search-as-you-type, over the cards in memory. Matches what
 * the server action it replaced matched, in the same order: the name, the
 * code, the brand, the lighting type in this locale (the only Arabic word
 * most products carry), or a whole family whose slug contains the term.
 * Only active products are in the index, so retired ones never turn up.
 */
export function searchCatalogue(
  cards: IndexCard[],
  term: string,
  locale: string,
): SearchResult {
  locale = indexLocale(locale);
  const needle = term.trim().toLocaleLowerCase(locale).slice(0, 80);
  if (needle.length < MIN_SEARCH_LENGTH) return EMPTY_SEARCH;
  const families = new Set<string>(familiesMatching(needle));

  const matched = cards.filter(
    (card) =>
      card.productName.toLocaleLowerCase(locale).includes(needle) ||
      card.productId.toLowerCase().includes(needle) ||
      card.brand.toLowerCase().includes(needle) ||
      (card.lightingTypeName ?? "").toLocaleLowerCase(locale).includes(needle) ||
      families.has(card.sectionType),
  );
  return {
    hits: matched.slice(0, SEARCH_SHOWN).map((card) => ({
      productId: card.productId,
      productName: card.productName,
      brand: card.brand,
      price: card.price,
      discount: card.discount,
      madeToOrder: card.madeToOrder,
      image: card.productImages[0] ?? null,
      sectionType: card.sectionType,
      spotlightType: card.spotlightType,
      typeName: card.lightingTypeName ?? null,
    })),
    total: matched.length,
  };
}
