import { publishedCard } from "@/lib/search-index";
import { catalogueCards } from "@/lib/shop.server";

/**
 * The catalogue's cards for one locale, as JSON — what the shop filters,
 * sorts and pages, what the header search filters and what the
 * recently-viewed rail renders, all in the browser.
 *
 * Each used to be a function run per use: the shop one render per filter
 * click, the search one call per pause in typing, the rail one call per page
 * view by a returning visitor. This is prerendered per locale and served
 * from the CDN instead. It reads catalogueCards, so it carries
 * that entry's tags (CATALOGUE, CARDS) and cacheLife: an admin write, an
 * order or a review that changes a card regenerates it like any other page.
 */
export function generateStaticParams() {
  return [{ locale: "ar" }, { locale: "en" }];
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
  return Response.json(cards.map(publishedCard));
}
