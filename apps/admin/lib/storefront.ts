import "server-only";

import { CATALOGUE_TAG, MAX_REVALIDATE_TAGS, cardsTag, productTag } from "@repo/catalog";
import { prisma, type Prisma } from "@repo/database";
import { after } from "next/server";

/**
 * Tells the storefront (apps/web) that catalogue data changed, so it drops
 * its cached products, prices, stock and promotions instead of serving them
 * until its one-day cache lifetime (CATALOGUE_REVALIDATE) runs out.
 *
 * The storefront is a separate Next app: this app's revalidateTag cannot
 * reach its cache, so it is an authenticated POST to its /api/revalidate.
 * Runs after the response (`after`), so an admin save never waits on it,
 * and a failure is logged, never thrown — the storefront's cache still
 * expires on its own.
 *
 * Needs NEXT_PUBLIC_APP_URL (the storefront's URL) and
 * STOREFRONT_REVALIDATE_SECRET (the same value in both apps).
 */
const REVALIDATE_ATTEMPTS = 3;

export function revalidateStorefront(tags: string[] = [CATALOGUE_TAG]): void {
  if (tags.length === 0) return;
  // The route takes a bounded list; past it, drop everything once.
  if (tags.length > MAX_REVALIDATE_TAGS) tags = [CATALOGUE_TAG];
  const base = process.env.NEXT_PUBLIC_APP_URL;
  const secret = process.env.STOREFRONT_REVALIDATE_SECRET;
  if (!base || !secret) {
    // Not an error (local dev runs without it), but in production it means
    // every admin save waits for the storefront's own cache timer.
    console.warn("Storefront revalidation skipped: NEXT_PUBLIC_APP_URL or STOREFRONT_REVALIDATE_SECRET is not set.");
    return;
  }

  after(async () => {
    // Revalidation is idempotent, so a failed call is retried: the
    // storefront's own backstop is a day, too long to leave a price stale.
    for (let attempt = 1; attempt <= REVALIDATE_ATTEMPTS; attempt++) {
      try {
        const response = await fetch(new URL("/api/revalidate", base), {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
          body: JSON.stringify({ tags }),
          signal: AbortSignal.timeout(5_000),
        });
        if (response.ok) return;
        console.error(`Storefront revalidation answered ${response.status} for ${tags.join(", ")} (attempt ${attempt})`);
        // A 4xx (bad secret, bad body) will not get better on a retry.
        if (response.status < 500) return;
      } catch (error) {
        console.error(`Storefront revalidation failed (attempt ${attempt}):`, error);
      }
      if (attempt < REVALIDATE_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
    }
  });
}

/**
 * One product changed: drops its page and, unless the change shows on no
 * card (`cards: false` — specs, description, bulbs), its family's cards.
 * The rest of the storefront stays cached.
 *
 * Only for edits that leave alone which products exist and are on sale
 * (create, delete, restore, active, brand) and reach one product: those
 * need the whole catalogue (the sitemap, the known codes, the promo bar).
 */
export async function revalidateStorefrontProduct(
  where: Prisma.ProductWhereInput,
  { cards = true }: { cards?: boolean } = {},
): Promise<void> {
  const product = await prisma.product
    .findFirst({ where, select: { productId: true, sectionType: true } })
    // The write already happened: refreshing too much beats failing it.
    .catch(() => null);
  if (!product) return revalidateStorefront();
  const page = productTag(product.productId);
  revalidateStorefront(cards ? [page, cardsTag(product.sectionType)] : [page]);
}
