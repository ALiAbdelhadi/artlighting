import "server-only";

import { prisma } from "@repo/database";
import { CATALOGUE_TAG, orderStockLevels, placedOrderTags } from "@repo/catalog";
import { cacheLife, cacheTag } from "next/cache";

// The tags themselves live in @repo/catalog (storefront-tags.ts), which the
// admin writes against too.
export {
  CARDS_TAG,
  CATALOGUE_TAG,
  cardsTag,
  expandTag,
  isRevalidatableTag,
  productTag,
  reviewsTag,
} from "@repo/catalog";

/**
 * What a confirmed order must invalidate: placedOrderTags, or the whole
 * catalogue when a coupon has used its last use (the promo bar). Above the
 * "few left" mark a card shows no stock at all, so the shop and the other
 * prerendered pages are left alone.
 */
export async function tagsForOrder(orderId: number): Promise<string[]> {
  try {
    const [levels, claims] = await Promise.all([
      orderStockLevels(orderId),
      prisma.discountRedemption.findMany({
        where: { orderId },
        select: { discount: { select: { usageLimit: true, usageCount: true } } },
      }),
    ]);
    const couponSpent = claims.some(({ discount }) => discount.usageLimit !== null && discount.usageCount >= discount.usageLimit);
    // A spent coupon changes the promo bar, which only CATALOGUE covers.
    return couponSpent ? [CATALOGUE_TAG] : placedOrderTags(levels);
  } catch (error) {
    // The order is placed either way; refreshing too much beats too little.
    console.error("Order cache tags failed:", error);
    return [CATALOGUE_TAG];
  }
}

/**
 * How long catalogue data is served before it is refreshed in the
 * background: the "catalogue" profile's revalidate in next.config.ts.
 */
const CATALOGUE_REVALIDATE = 86400;

/**
 * Every future start or end of an active discount, as epoch milliseconds.
 *
 * Cached (remote, under CATALOGUE) so the many catalogue entries do not
 * each query the discounts when they fill. The list only changes when the
 * admin creates, edits or toggles a discount, and each of those
 * invalidates CATALOGUE; a boundary that has since passed is skipped by
 * the reader, so the entry needs no shorter life of its own.
 */
async function discountBoundaries(): Promise<number[]> {
  "use cache: remote";
  cacheTag(CATALOGUE_TAG);
  cacheLife("catalogue");
  const now = new Date();
  const upcoming = await prisma.discount.findMany({
    where: { isActive: true, OR: [{ startsAt: { gt: now } }, { endsAt: { gt: now } }] },
    select: { startsAt: true, endsAt: true },
  });
  return upcoming
    .flatMap(({ startsAt, endsAt }) => [startsAt, endsAt])
    .filter((at): at is Date => at !== null && at > now)
    .map((at) => at.getTime());
}

/**
 * cacheLife for anything whose figures depend on the discounts live right
 * now. Normally the "catalogue" profile (1 day, refreshed on admin
 * writes). When a discount starts or ends sooner than that, the entry
 * expires at that moment instead: a card must not keep advertising a
 * promotion the checkout has already stopped applying.
 *
 * Must be called inside a `"use cache"` scope.
 */
export async function catalogueCacheLife(now = new Date()): Promise<void> {
  let next = Infinity;
  for (const at of await discountBoundaries()) {
    if (at > now.getTime()) next = Math.min(next, at - now.getTime());
  }

  const seconds = Math.ceil(next / 1000);
  if (seconds >= CATALOGUE_REVALIDATE) {
    cacheLife("catalogue");
    return;
  }
  const revalidate = Math.max(1, seconds);
  // `stale` stays at 30 s: the client router never keeps less than that
  // anyway, and a `stale` under 30 s takes the entry out of prerenders, so in
  // the last half minute before a boundary every page using it would render
  // per request. The server still refreshes at the boundary (`revalidate`).
  cacheLife({ stale: 30, revalidate, expire: Math.max(revalidate, 3600) });
}
