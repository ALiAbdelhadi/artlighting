import { LEGACY_SHOP_URLS } from "@/lib/shop-crawl";
import { SITE_URL } from "@/lib/site";
import type { MetadataRoute } from "next";

const PRIVATE = ["/api/", "/*/preview/", "/*/confirm", "/*/complete", "/*/thank-you", "/*/sign-in", "/*/sign-up"];

/** Crawl the storefront; keep crawlers out of checkout, account and API routes. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        // The landing pages' old query-string addresses are indexed, and
        // they redirect to the path with that query string kept. Both forms
        // stay fetchable, exactly ($) and nothing longer, so a crawler
        // follows the redirect to the page instead of stopping at the rule
        // below. The longest matching rule wins, so these outrank it.
        allow: ["/", ...["", "/en", "/ar"].flatMap((prefix) => LEGACY_SHOP_URLS.map((url) => `${prefix}${url}$`))],
        disallow: [...PRIVATE,
          // The shop's landing pages are paths (/products/indoor/linear) and
          // crawlable. A query string on one is a filtered view of the same
          // page: canonicals alone do not stop crawlers traversing every
          // checkbox permutation.
          "/products?", "/*/products?", "/products/*?", "/*/products/*?",
          "/*?*sort=", "/*?*min=", "/*?*max=", "/*?*q=", "/*?*sale="],
      },
      {
        // Specific groups do not inherit the wildcard group's exclusions.
        userAgent: "GPTBot",
        allow: "/",
        disallow: [...PRIVATE, "/*?"],
      },
      {
        userAgent: ["SERankingBacklinksBot", "GoogleOther"],
        disallow: [...PRIVATE, "/products", "/*/products"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
