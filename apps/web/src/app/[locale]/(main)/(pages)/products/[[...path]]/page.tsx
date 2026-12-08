import { ClosingCta } from "@/components/closing-cta";
import { BreadcrumbJsonLd } from "@/components/editorial/page-header";
import { ShopLoading } from "@/components/page-loading";
import { ShopExplorer } from "@/components/shop/shop-explorer";
import { SHOP_PENDING_SCRIPT } from "@/components/shop/shop-pending";
import { APPLICATIONS } from "@/content/applications";
import { pick } from "@/content/l10n";
import { getLocaleFromParams } from "@/lib/i18n/utils";
import { constructMetadata } from "@/lib/metadata";
import { publishedCard } from "@/lib/search-index";
import { isShopLanding, SHOP_LANDING_PATHS } from "@/lib/shop-crawl";
import { shopCrumbs, shopMeta } from "@/lib/shop-heading";
import { parseShopQuery, shopLanding } from "@/lib/shop-query";
import { searchShop } from "@/lib/shop.server";
import { shopParams } from "@/lib/shop-url";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";

type Props = { params: Promise<{ locale: string; path?: string[] }> };

/**
 * The shop's landing pages: /products, /products/<family> and
 * /products/<family>/<type> (lib/shop-crawl.ts), each prerendered.
 *
 * The page never reads the query string. Reading it made every visit a
 * function run, however well the contents were cached, and the URL space
 * of filters is unbounded. Brand, sale, price, further families and types,
 * sort, search and page are applied in the browser instead (ShopExplorer)
 * over the catalogue index, so a visit costs what a static page costs,
 * whoever sends it and whatever its query string says.
 */
export function generateStaticParams() {
  return SHOP_LANDING_PATHS.map((path) => ({ path: path.split("/").slice(2) }));
}

/** The landing a request's segments name, or null: not a family, or a type that is not one of its own. */
function landingPath(path: string[] | undefined): string | null {
  const landing = ["/products", ...(path ?? [])].join("/");
  return isShopLanding(landing) ? landing : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const awaited = await params;
  const locale = getLocaleFromParams(awaited);
  const landing = landingPath(awaited.path);
  if (!landing) return constructMetadata({ locale, noIndex: true });
  const t = await getTranslations({ locale, namespace: "shop" });
  // Each landing is a page in its own right — its own title, its own
  // canonical. Every filtered view of it carries the same canonical, so a
  // crawler does not index a page per checkbox.
  return constructMetadata({
    locale,
    path: landing,
    ...shopMeta(shopLanding(parseShopQuery(shopParams(landing))), locale, t),
  });
}

// The whole page is the catalogue query below, so a navigation here has no
// shared part to show first: it blocks, like the home page. Validation only;
// the page is prerendered all the same.
export const instant = false;

/**
 * Every product, in one place.
 *
 * The storefront had no page like this: a shopper reached a product only
 * down brand → family → lighting type → product, with no way to see every
 * chandelier at once, everything on sale, or anything by price. The
 * funnel still exists for people who browse that way; this is for the ones
 * who know what they want.
 */
export default async function ShopPage({ params }: Props) {
  const awaited = await params;
  const locale = getLocaleFromParams(awaited);
  const landing = landingPath(awaited.path);
  if (!landing) notFound();
  setRequestLocale(locale);

  const query = parseShopQuery(shopParams(landing));
  const [t, tFamily, tNav, initial] = await Promise.all([
    getTranslations({ locale, namespace: "shop" }),
    getTranslations({ locale, namespace: "family" }),
    getTranslations({ locale, namespace: "nav" }),
    searchShop(query, locale),
  ]);

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: SHOP_PENDING_SCRIPT }} />
      <BreadcrumbJsonLd
        locale={locale}
        trail={[{ label: tNav("home"), href: "/" }, ...shopCrumbs(shopLanding(query), locale, t, tFamily)]}
      />
      <ShopExplorer
        landing={landing}
        // The cards go into the page's HTML: as the index publishes them.
        initial={{ ...initial, products: initial.products.map(publishedCard) }}
        // Only what the family intro's "used in" line prints.
        applications={APPLICATIONS.map((application) => ({
          slug: application.slug,
          name: pick(application.name, locale),
          types: application.types,
          families: application.families ?? [],
        }))}
        skeleton={<ShopLoading />}
      />
      {/* The end of the shelf is not a dead end: a person to ask. */}
      <ClosingCta locale={locale} />
    </>
  );
}
