"use client";

import { BreadcrumbTrail } from "@/components/editorial/breadcrumb-trail";
import ProductCard from "@/components/product-card/product-card";
import { SectionHeading } from "@/components/section-heading";
import { pick } from "@/content/l10n";
import { FAMILY_INTRO } from "@/content/lighting-types";
import { Link, usePathname } from "@/i18n/navigation";
import { formatNumber } from "@/lib/numbers";
import { loadCatalogueIndex, peekCatalogueIndex, type IndexCard } from "@/lib/search-index";
import { shopPage, type ShopPage } from "@/lib/shop-filter";
import { shopCrumbs, shopMeta } from "@/lib/shop-heading";
import { normalizeShopParams, parseShopQuery, SHOP_KEYS, shopLanding } from "@/lib/shop-query";
import { clearFilters, removeParams, setParam, shopHref, shopParams, toggleParam } from "@/lib/shop-url";
import type { ProductFamily } from "@repo/catalog/families";
import { SearchX, XIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { FamilyIntro, type IntroApplication } from "./family-intro";
import { ShopAction, type ShopGo } from "./shop-action";
import { ShopFilters } from "./shop-filters";
import { PAGE_OF_ID, ShopPagination } from "./shop-pagination";
import { PENDING } from "./shop-pending";
import { ShopSort } from "./shop-sort";

/** Cards whose photos load eagerly: the first row at the widest grid (4 columns). */
const ABOVE_THE_FOLD = 4;

interface Props {
  /** The page's own path, without the locale: the landing `initial` was rendered for. */
  landing: string;
  /** The landing's first page of products and its facets, as prerendered. */
  initial: ShopPage<IndexCard>;
  applications: IntroApplication[];
  /** Shown while a narrowed view waits for the catalogue index. */
  skeleton: ReactNode;
}

/**
 * The shop: every product, filtered, sorted and paged in the browser.
 *
 * The page around this is prerendered once per landing (the whole shop, a
 * family, a lighting type) and never reads the query string, so no visit
 * runs a function, whatever its filters. This component draws that same
 * landing from `initial` on the server, then follows the address bar: the
 * selection is the family and type in the path joined with the query
 * string (lib/shop-url.ts), applied over the catalogue index — the cached
 * file the header search already reads (lib/search-index.ts) — with the
 * same function the server used (lib/shop-filter.ts).
 *
 * A filter changes the address with history.pushState: no page load, the
 * back button undoes it, and the URL can be shared. The heading, trail and
 * tab title follow the selection, since a filter can move the view to
 * another landing without the page changing underneath.
 */
export function ShopExplorer({ landing, initial, applications, skeleton }: Props) {
  const locale = useLocale();
  const numberLocale = locale === "ar" ? "ar" : "en";
  const t = useTranslations("shop");
  const tFamily = useTranslations("family");
  const tNav = useTranslations("nav");
  const tError = useTranslations("error");

  // The address as the browser has it, without the locale. Null on the
  // server and until UrlBridge reports: the prerendered page cannot know its
  // query string, so the first render is the landing itself.
  const [url, setUrl] = useState<string | null>(null);
  const [cards, setCards] = useState(() => peekCatalogueIndex(locale));
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    loadCatalogueIndex(locale).then(setCards, () => setFailed(true));
  }, [locale]);
  // On arrival and on every change of address (a filter, a page, back): the
  // loader answers from memory while its copy is fresh and refetches once it
  // is not, so a tab left open does not keep filtering yesterday's prices.
  useEffect(load, [load, url]);

  const raw = useMemo(() => normalizeShopParams(shopParams(url ?? landing)), [url, landing]);
  const query = useMemo(() => parseShopQuery(raw), [raw]);
  const href = shopHref(raw);
  // From the index once the address is known and the index is here. Until
  // then the prerendered result stands for the one view it is right for.
  const result = useMemo(
    () => (url !== null && cards ? shopPage(cards, query, locale) : href === landing ? initial : null),
    [url, cards, query, locale, href, landing, initial],
  );

  // A page link is at the foot of the list it replaces. The view goes back
  // to the top, and so does the keyboard and a screen reader: focus moves to
  // the results once the new page is drawn, which reads their label and the
  // "page 2 of 5" line that describes them.
  const results = useRef<HTMLElement>(null);
  const [topVisits, setTopVisits] = useState(0);
  useEffect(() => {
    if (topVisits) results.current?.focus({ preventScroll: true });
  }, [topVisits]);

  const go = useCallback<ShopGo>(
    (next, options) => {
      const address = `/${locale}${next}`;
      if (address !== window.location.pathname + window.location.search) {
        // Next keeps usePathname and useSearchParams in step with this.
        window.history.pushState(null, "", address);
        setUrl(next);
      }
      if (options?.top) {
        window.scrollTo({ top: 0 });
        setTopVisits((count) => count + 1);
      }
    },
    [locale],
  );

  // The prerendered products are hidden by PENDING until this has taken over.
  useLayoutEffect(() => {
    if (url !== null) document.documentElement.removeAttribute(PENDING);
  }, [url]);

  // One address per selection: an old ?family=indoor&type=linear link lands
  // on /products/indoor/linear with its query string still attached (a
  // next.config.ts redirect cannot drop it). Keys that are not the shop's
  // (a campaign tag) are left as they came.
  useEffect(() => {
    if (url === null) return;
    const others = new URLSearchParams(url.split("?")[1] ?? "");
    for (const key of SHOP_KEYS) others.delete(key);
    const canonical = [href, others.toString()].filter(Boolean).join(href.includes("?") ? "&" : "?");
    if (canonical !== url) window.history.replaceState(null, "", `/${locale}${canonical}`);
  }, [url, href, locale]);

  const { family, type } = shopLanding(query);
  const { title } = shopMeta({ family, type }, locale, t);
  useEffect(() => {
    if (url !== null) document.title = title;
  }, [url, title]);

  // Not in the prerendered page (see UrlBridge): false on the server and
  // while hydrating, true from the first render in the browser after that.
  const inBrowser = useSyncExternalStore(subscribeToNothing, () => true, () => false);
  const bridge = inBrowser && <UrlBridge onUrl={setUrl} />;
  const frame = "mx-auto w-full max-w-screen-2xl px-4 pb-12 pt-5 sm:px-6 md:pt-8 lg:px-10 lg:pb-16";

  if (!result) {
    return (
      <>
        {bridge}
        {failed ? (
          <div className={frame}>
            <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border px-6 py-20 text-center">
              <p className="text-[length:var(--text-lg)] font-medium">{t("loadFailedTitle")}</p>
              <p className="max-w-sm text-pretty text-muted-foreground">{t("loadFailedBody")}</p>
              <button
                type="button"
                onClick={() => {
                  setFailed(false);
                  load();
                }}
                className="mt-2 inline-flex min-h-10 cursor-pointer items-center rounded-md bg-primary px-5 font-medium text-primary-foreground transition-[background-color,transform] duration-[var(--dur-press)] ease-[var(--ease-out)] hover:bg-primary/90 active:scale-[0.98]"
              >
                {tError("retry")}
              </button>
            </div>
          </div>
        ) : (
          skeleton
        )}
      </>
    );
  }

  const brandLabel = (value: string) => (value === "balcom" ? t("brand.balcom") : t("brand.misterLed"));

  // What is currently narrowing the list, each removable on its own.
  const chips = [
    ...query.families.map((family) => ({
      label: tFamily(family),
      href: toggleParam(raw, "family", family.toLowerCase()),
    })),
    ...query.brands.map((brand) => ({ label: brandLabel(brand), href: toggleParam(raw, "brand", brand) })),
    ...query.types.map((type) => ({
      label: result.facets.type.find((f) => f.value === type)?.label ?? type,
      href: toggleParam(raw, "type", type),
    })),
    ...(query.onSale ? [{ label: t("onSale"), href: setParam(raw, "sale", null) }] : []),
    ...(query.priceMin !== null || query.priceMax !== null
      ? [{ label: t("priceChip"), href: removeParams(raw, ["min", "max"]) }]
      : []),
    ...(query.q ? [{ label: `“${query.q}”`, href: setParam(raw, "q", null) }] : []),
  ];

  // Quick category pills: only on the bare shop, where the sidebar is the
  // one other way in.
  const showCategories = query.families.length === 0 && !query.q;
  const categories = [
    { key: "all", label: t("categoryAll"), count: formatNumber(result.total, numberLocale), href: setParam(raw, "family", null), current: true },
    ...result.facets.family.map((f) => ({
      key: f.value,
      label: tFamily(f.value as ProductFamily),
      count: formatNumber(f.count, numberLocale),
      href: setParam(raw, "family", f.value.toLowerCase()),
      current: false,
    })),
    ...(result.facets.sale > 0
      ? [{ key: "sale", label: t("onSale"), count: formatNumber(result.facets.sale, numberLocale), href: setParam(raw, "sale", "1"), current: false }]
      : []),
  ];

  return (
    <>
      {bridge}
      {/* In the page's HTML beside the products, for a narrowed URL's first paint (see PENDING). */}
      <div className="hidden [html[data-shop-pending]_&]:block">{skeleton}</div>
      <div className={`${frame} [html[data-shop-pending]_&]:hidden`}>
        <BreadcrumbTrail
          label={tNav("breadcrumb")}
          className="mb-3 md:mb-6"
          trail={[{ label: tNav("home"), href: "/" }, ...shopCrumbs({ family, type }, locale, t, tFamily)]}
        />
        <SectionHeading
          as="h1"
          eyebrow={type ? pick(FAMILY_INTRO[family!].title, locale) : family ? t("title") : undefined}
          title={type ? pick(type.search, locale) : family ? pick(FAMILY_INTRO[family].title, locale) : t("heading")}
          subtitle={t("count", { count: result.total, formatted: formatNumber(result.total, numberLocale) })}
          subtitleLive
          // Below lg the sort sits beside the filter button in the sticky
          // toolbar (ShopFilters); here it is the desktop's.
          action={
            <div className="hidden lg:block">
              <ShopSort value={query.sort} params={raw} go={go} />
            </div>
          }
          // A phone's first screen is for products: the page title one step
          // down the scale there, the desktop's unchanged.
          className="mb-0 border-b border-border pb-4 md:pb-6 lg:mb-0 max-md:[&_h1]:text-[length:var(--text-2xl)]"
        />

        {family && (
          <FamilyIntro
            family={family}
            locale={locale}
            params={raw}
            go={go}
            typeFacets={result.facets.type}
            activeTypes={query.types}
            applications={applications}
          />
        )}

        {showCategories && (
          <nav aria-label={t("categoriesLabel")} className="-mx-4 overflow-x-auto px-4 pt-4 sm:-mx-6 sm:px-6 md:pt-5 lg:mx-0 lg:px-0">
            <ul className="flex w-max items-center gap-2 lg:w-auto lg:flex-wrap">
              {categories.map((pill) => (
                <li key={pill.key} className="shrink-0">
                  <ShopAction
                    href={pill.href}
                    go={go}
                    aria-current={pill.current ? "page" : undefined}
                    className={`inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full border bg-card px-3.5 text-[length:var(--text-sm)] transition-colors duration-[var(--dur-hover)] ease-[var(--ease-out)] sm:min-h-9 ${
                      pill.current
                        ? "border-primary font-medium text-primary"
                        : "border-border hover:border-primary/60"
                    }`}
                  >
                    {pill.label}
                    <span className="text-[length:var(--text-xs)] tabular-nums text-muted-foreground">{pill.count}</span>
                  </ShopAction>
                </li>
              ))}
            </ul>
          </nav>
        )}

        {chips.length > 0 && (
          <ul className="flex flex-wrap items-center gap-2 pt-4 md:pt-5" aria-label={t("activeFilters")}>
            {chips.map((chip) => (
              <li key={chip.href + chip.label}>
                <ShopAction
                  href={chip.href}
                  go={go}
                  className="group inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border bg-card pe-2.5 ps-3 text-[length:var(--text-sm)] transition-colors duration-[var(--dur-hover)] ease-[var(--ease-out)] hover:border-primary/60 sm:min-h-8"
                >
                  {chip.label}
                  <XIcon className="size-3.5 text-muted-foreground group-hover:text-foreground" aria-hidden />
                  <span className="sr-only">{t("remove")}</span>
                </ShopAction>
              </li>
            ))}
            <li>
              <ShopAction
                href={clearFilters(raw)}
                go={go}
                className="inline-flex min-h-10 items-center px-1 text-[length:var(--text-sm)] font-medium text-muted-foreground underline-offset-4 transition-colors duration-[var(--dur-hover)] hover:text-foreground hover:underline sm:min-h-8"
              >
                {t("clearAll")}
              </ShopAction>
            </li>
          </ul>
        )}

        <div className="grid gap-x-10 pt-3 md:pt-6 lg:grid-cols-[16rem_minmax(0,1fr)] lg:pt-8">
          <ShopFilters query={query} facets={result.facets} priceBounds={result.priceBounds} params={raw} go={go} />

          <section ref={results} tabIndex={-1} aria-label={t("results")} aria-describedby={PAGE_OF_ID} className="outline-none">
            {result.products.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border px-6 py-20 text-center">
                <SearchX className="size-6 text-muted-foreground" strokeWidth={1.5} aria-hidden />
                <p className="text-[length:var(--text-lg)] font-medium">{t("emptyTitle")}</p>
                <p className="max-w-sm text-pretty text-muted-foreground">{t("emptyBody")}</p>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
                  <ShopAction
                    href={clearFilters(raw)}
                    go={go}
                    className="inline-flex min-h-10 items-center rounded-md bg-primary px-5 font-medium text-primary-foreground transition-[background-color,transform] duration-[var(--dur-press)] ease-[var(--ease-out)] hover:bg-primary/90 active:scale-[0.98]"
                  >
                    {t("clearAll")}
                  </ShopAction>
                  {/* A way out that is not another filter: the whole catalogue. */}
                  <Link
                    prefetch={false}
                    href="/products"
                    className="inline-flex min-h-10 items-center rounded-md border border-border bg-card px-5 font-medium transition-[border-color,transform] duration-[var(--dur-press)] ease-[var(--ease-out)] hover:border-primary/60 active:scale-[0.98]"
                  >
                    {tNav("allProducts")}
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <ul className="grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-6 md:grid-cols-3 xl:grid-cols-4">
                  {result.products.map((product, index) => (
                    <li key={product.id}>
                      {/* The first row on any width (2 on a phone, up to 4 on
                          a wide screen) is above the fold: load it now. */}
                      <ProductCard product={product} locale={locale} eager={index < ABOVE_THE_FOLD} />
                    </li>
                  ))}
                </ul>
                <ShopPagination page={result.page} pageCount={result.pageCount} params={raw} go={go} />
              </>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

const subscribeToNothing = () => () => {};

/**
 * Reports the address whenever the router's changes: a filter here, the back
 * button, or a link elsewhere on the page that leads to the shop (the
 * header's "Offers"). In a layout effect, so the view is right before it is
 * painted.
 *
 * useSearchParams cannot be read while the page is prerendered, so this is
 * rendered in the browser only (`inBrowser`) and draws nothing: the
 * prerendered page stays whole, with no boundary left for the browser or a
 * function to finish.
 */
function UrlBridge({ onUrl }: { onUrl: (url: string) => void }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useLayoutEffect(() => {
    onUrl(search ? `${pathname}?${search}` : pathname);
  }, [onUrl, pathname, search]);
  return null;
}
