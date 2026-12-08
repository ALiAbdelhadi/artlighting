import { familySlug } from "@repo/catalog/families";
import { pick } from "@/content/l10n";
import { FAMILY_INTRO } from "@/content/lighting-types";
import type { Crumb } from "@/components/editorial/breadcrumb-trail";
import type { shopLanding } from "./shop-query";

/**
 * What a shop view is called, from the landing its selection narrows to.
 *
 * The server needs these for each prerendered landing page (metadata, the
 * breadcrumb's structured data) and the browser needs them again when a
 * filter moves the view to another landing without a page load, so both
 * read them from here. The translators are passed in: getTranslations on
 * the server, useTranslations in the browser.
 */
type Landing = ReturnType<typeof shopLanding>;
type Translate = (key: string, values?: Record<string, string>) => string;

/** The trail under "Home". `tShop` and `tFamily` are the "shop" and "family" namespaces. */
export function shopCrumbs({ family, type }: Landing, locale: string, tShop: Translate, tFamily: Translate): Crumb[] {
  if (!family) return [{ label: tShop("title") }];
  if (!type) return [{ label: tShop("title"), href: "/products" }, { label: tFamily(family) }];
  return [
    { label: tShop("title"), href: "/products" },
    { label: tFamily(family), href: `/products/${familySlug(family)}` },
    { label: pick(type.name, locale) },
  ];
}

/** The page title and description. `tShop` is the "shop" namespace. */
export function shopMeta({ family, type }: Landing, locale: string, tShop: Translate): { title: string; description: string } {
  if (family && type) {
    // One lighting type is what the old /category/<brand>/<family>/<type>
    // pages were, and what people search for — "flood lights", "كشافات
    // فلود لايت" — so it has a page of its own rather than folding into
    // the family.
    return {
      title: tShop("typeMetaTitle", { type: pick(type.search, locale) }),
      description: tShop("typeMetaDescription", {
        type: locale === "ar" ? pick(type.name, locale) : pick(type.name, locale).toLowerCase(),
        purpose: pick(type.purpose, locale),
      }),
    };
  }
  if (family) {
    const intro = FAMILY_INTRO[family];
    return {
      title: tShop("familyMetaTitle", { family: pick(intro.title, locale) }),
      description: pick(intro.body, locale).slice(0, 160),
    };
  }
  return { title: tShop("metaTitle"), description: tShop("metaDescription") };
}
