import { INDEX_OMITTED, type IndexCard } from "@/lib/search-index";
import { catalogueCards, type ShopCard } from "@/lib/shop.server";

/**
 * The catalogue's cards for one locale, as JSON — what the header search
 * filters and the recently-viewed rail renders, in the browser.
 *
 * Both used to be server actions: the search one call per pause in typing,
 * the rail one call per page view by a returning visitor, each a billed
 * function run reading the whole catalogue. This is prerendered per locale
 * and served from the CDN instead. It reads catalogueCards, so it carries
 * that entry's tags (CATALOGUE, CARDS) and cacheLife: an admin write, an
 * order or a review that changes a card regenerates it like any other page.
 */
export function generateStaticParams() {
  return [{ locale: "ar" }, { locale: "en" }];
}

/**
 * Cards show stock only at or below 5 (product-card.tsx, LOW_STOCK), so a
 * higher count is published as 6: the same card, without listing the exact
 * inventory of every product in one public file.
 */
const SHOWN_STOCK_CAP = 6;

/** One card as published: the browser-unused fields dropped, stock capped. */
function indexCard(card: ShopCard): IndexCard {
  const published: Partial<ShopCard> = { ...card };
  for (const key of INDEX_OMITTED) delete published[key];
  if (typeof card.quantity === "number" && card.quantity > SHOWN_STOCK_CAP) {
    published.quantity = SHOWN_STOCK_CAP;
  }
  return published as IndexCard;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale } = await params;
  if (locale !== "ar" && locale !== "en") {
    return new Response(null, { status: 404 });
  }
  const cards = await catalogueCards(locale);
  return Response.json(cards.map(indexCard));
}
