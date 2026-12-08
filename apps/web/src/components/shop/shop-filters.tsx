"use client";

import { familySlug, type ProductFamily } from "@repo/catalog/families";
import { convertArabicToEnglishNumbers, formatNumber } from "@/lib/numbers";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetDescription,
  SheetTitle,
} from "@repo/ui/components/sheet";
import type { Facet } from "@/lib/shop-filter";
import type { ShopQuery } from "@/lib/shop-query";
import {
  removeParams,
  setParam,
  toggleParam,
  type ShopParams,
} from "@/lib/shop-url";
import { useScrollEdges } from "@/lib/use-scroll-edges";
import { cn } from "@/lib/utils";
import type { ShopGo } from "./shop-action";
import { ShopSort } from "./shop-sort";
import { SlidersHorizontalIcon, XIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

interface Props {
  query: ShopQuery;
  facets: { family: Facet[]; brand: Facet[]; type: Facet[]; sale: number };
  priceBounds: { min: number; max: number };
  params: ShopParams;
  go: ShopGo;
}

/**
 * The filter rail: a sticky column beside the grid on a wide screen, a sheet
 * from the side on a phone. The same markup renders in both, so a filter
 * cannot exist on one and not the other.
 *
 * Every option is a checkbox carrying its count: Space toggles it, and its
 * label is the whole row. The counts exclude the facet's own selection — tick "chandelier" and "indoor" still says how many it
 * would add — and an option that would lead to nothing is shown disabled
 * rather than left to produce an empty page.
 */
export function ShopFilters(props: Props) {
  const t = useTranslations("shop");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const activeCount =
    props.query.families.length +
    props.query.brands.length +
    props.query.types.length +
    (props.query.onSale ? 1 : 0) +
    (props.query.priceMin !== null || props.query.priceMax !== null ? 1 : 0);

  const railRef = useScrollEdges<HTMLDivElement>();

  // A filter changes the list; the sheet should not stay open over the result.
  useEffect(() => {
    setOpen(false);
  }, [props.params]);

  return (
    <>
      {/* Phone and tablet: filter and sort on one row that stays just under
          the sticky header (h-16), full-bleed over the page gutter, so the
          cards scroll beneath it. Two stacked rows cost the first screen its
          first products. */}
      <div className="sticky top-[var(--store-header-height)] z-30 -mx-4 mb-5 flex items-center justify-between gap-3 border-b border-border bg-background px-4 py-2.5 sm:-mx-6 sm:px-6 lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border border-input bg-card px-4 font-medium transition-colors duration-[var(--dur-hover)] hover:border-primary/60"
          aria-expanded={open}
          aria-controls="shop-filters"
        >
          <SlidersHorizontalIcon className="size-4" aria-hidden />
          {t("filter")}
          {activeCount > 0 && (
            <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[length:var(--text-2xs)] tabular-nums text-primary-foreground">
              {activeCount}
            </span>
          )}
        </button>
        <div className="min-w-0">
          <ShopSort value={props.query.sort} params={props.params} go={props.go} compact />
        </div>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side={locale === "ar" ? "right" : "left"}
          showCloseButton={false}
          className="flex w-[min(22rem,90vw)] flex-col gap-0 p-5"
        >
          <SheetHeader className="mb-5 flex-row items-center justify-between p-0">
            <SheetTitle>{t("filter")}</SheetTitle>
            <SheetClose
              className="grid size-11 place-items-center rounded-md hover:bg-muted"
              aria-label={t("close")}
            >
              <XIcon className="size-5" aria-hidden />
            </SheetClose>
          </SheetHeader>
          <SheetDescription className="sr-only">
            {t("filterDescription")}
          </SheetDescription>
          <div
            id="shop-filters"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            <FilterBody {...props} />
          </div>
        </SheetContent>
      </Sheet>
      <aside
        aria-label={t("filter")}
        className="hidden lg:sticky lg:top-[calc(var(--store-header-height)+1rem)] lg:block lg:h-fit lg:max-h-[calc(100dvh-var(--store-header-height)-2rem)]"
      >
        <div
          ref={railRef}
          className="scroll-fade max-h-[inherit] overflow-y-auto overscroll-contain pe-2 pb-5"
        >
          <FilterBody {...props} />
        </div>
      </aside>
    </>
  );
}

function FilterBody({ query, facets, priceBounds, params, go }: Props) {
  const t = useTranslations("shop");
  const tFamily = useTranslations("family");
  const locale = useLocale();
  const n = (value: number) =>
    formatNumber(value, locale === "ar" ? "ar" : "en");

  return (
    <div className="space-y-8">
      <Group title={t("group.sale")}>
        <Option
          onToggle={() => go(setParam(params, "sale", query.onSale ? null : "1"))}
          selected={query.onSale}
          label={t("onSale")}
          count={facets.sale}
          n={n}
        />
      </Group>

      <Group title={t("group.family")}>
        {facets.family.map((facet) => (
          <Option
            key={facet.value}
            onToggle={() =>
              go(toggleParam(params, "family", familySlug(facet.value as ProductFamily)))
            }
            selected={query.families.includes(facet.value as ProductFamily)}
            label={tFamily(facet.value)}
            count={facet.count}
            n={n}
          />
        ))}
      </Group>

      <Group title={t("group.brand")}>
        {facets.brand.map((facet) => (
          <Option
            key={facet.value}
            onToggle={() => go(toggleParam(params, "brand", facet.value))}
            selected={query.brands.includes(facet.value)}
            label={
              facet.value === "balcom"
                ? t("brand.balcom")
                : t("brand.misterLed")
            }
            count={facet.count}
            n={n}
          />
        ))}
      </Group>

      <Group title={t("group.price")}>
        <PriceRange
          key={`${query.priceMin}:${query.priceMax}`}
          query={query}
          bounds={priceBounds}
          params={params}
          go={go}
        />
      </Group>

      {facets.type.length > 1 && (
        <Group title={t("group.type")}>
          <TypeList>
            {facets.type.map((facet) => (
              <Option
                key={facet.value}
                onToggle={() => go(toggleParam(params, "type", facet.value))}
                selected={query.types.includes(facet.value)}
                label={facet.label}
                count={facet.count}
                n={n}
              />
            ))}
          </TypeList>
        </Group>
      )}
    </div>
  );
}

/**
 * The lighting types: the one group long enough to need its own box. It
 * fades at whichever edge has more below or above it, since no scrollbar
 * shows (see .scroll-fade).
 */
function TypeList({ children }: { children: ReactNode }) {
  const ref = useScrollEdges<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className="scroll-fade max-h-72 space-y-0.5 overflow-y-auto overscroll-contain pe-1"
    >
      {children}
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h2
        id={id}
        className="mb-3 font-[family-name:var(--font-body)] text-[length:var(--text-xs)] font-semibold text-muted-foreground ltr:uppercase ltr:tracking-wider"
      >
        {title}
      </h2>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

function Option({
  onToggle,
  selected,
  label,
  count,
  n,
}: {
  onToggle: () => void;
  selected: boolean;
  label: string;
  count: number;
  n: (value: number) => string;
}) {
  // Nothing behind it and not already chosen: shown, but not a dead end.
  const empty = count === 0 && !selected;
  return (
    <label
      className={cn(
        "relative flex min-h-10 items-center gap-3 rounded-md px-2 py-1.5 lg:min-h-0",
        empty
          ? "text-muted-foreground/60"
          : "cursor-pointer transition-colors duration-[var(--dur-hover)] hover:bg-muted has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
        selected && "font-medium",
      )}
    >
      {/* The real control: the box drawn beside it only shows its state. */}
      <input type="checkbox" className="sr-only" checked={selected} disabled={empty} onChange={onToggle} />
      <span
        aria-hidden
        className={cn(
          "grid size-4 shrink-0 place-items-center rounded-sm border transition-colors duration-[var(--dur-hover)]",
          selected
            ? "border-primary bg-primary text-primary-foreground"
            : "border-input",
        )}
      >
        {selected && (
          <svg
            viewBox="0 0 12 12"
            className="size-2.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M2.5 6.2 5 8.5l4.5-5" />
          </svg>
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="tabular-nums text-[length:var(--text-xs)] text-muted-foreground">
        {n(count)}
      </span>
    </label>
  );
}

/**
 * A range entered as two numbers. A dual slider looks newer and is worse
 * for this: the prices span 676 to 15,000, and a thumb moved a pixel is
 * forty pounds.
 */
function PriceRange({
  query,
  bounds,
  params,
  go,
}: {
  query: ShopQuery;
  bounds: Props["priceBounds"];
  params: ShopParams;
  go: ShopGo;
}) {
  const t = useTranslations("shop");
  const locale = useLocale();
  const digits = (value: string | number) =>
    value === ""
      ? ""
      : new Intl.NumberFormat(locale === "ar" ? "ar-EG-u-nu-arab" : "en-US", {
          useGrouping: false,
        }).format(Number(value));
  const [min, setMin] = useState(query.priceMin?.toString() ?? "");
  const [max, setMax] = useState(query.priceMax?.toString() ?? "");
  const id = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    go(removeParams({ ...params, min: min.trim() || undefined, max: max.trim() || undefined }, []));
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor={`${id}-min`}
            className="mb-1 block text-xs text-muted-foreground"
          >
            {t("priceMin")}
          </label>
          <input
            id={`${id}-min`}
            inputMode="numeric"
            dir="ltr"
            placeholder={digits(bounds.min)}
            value={digits(min)}
            onChange={(event) =>
              setMin(
                convertArabicToEnglishNumbers(event.target.value).replace(
                  /[^\d]/g,
                  "",
                ),
              )
            }
            className="h-11 w-full min-w-0 rounded-md border border-input bg-card px-2.5 tabular-nums lg:h-9"
          />
        </div>
        <div>
          <label
            htmlFor={`${id}-max`}
            className="mb-1 block text-xs text-muted-foreground"
          >
            {t("priceMax")}
          </label>
          <input
            id={`${id}-max`}
            inputMode="numeric"
            dir="ltr"
            placeholder={digits(bounds.max)}
            value={digits(max)}
            onChange={(event) =>
              setMax(
                convertArabicToEnglishNumbers(event.target.value).replace(
                  /[^\d]/g,
                  "",
                ),
              )
            }
            className="h-11 w-full min-w-0 rounded-md border border-input bg-card px-2.5 tabular-nums lg:h-9"
          />
        </div>
      </div>
      <button
        type="submit"
        className="min-h-11 w-full rounded-md border border-input text-[length:var(--text-sm)] font-medium transition-[border-color,transform] duration-[var(--dur-press)] ease-[var(--ease-out)] hover:border-primary/60 active:scale-[0.98] lg:h-9"
      >
        {t("applyPrice")}
      </button>
    </form>
  );
}
