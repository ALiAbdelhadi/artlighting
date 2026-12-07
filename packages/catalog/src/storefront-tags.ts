import { prisma, type Db } from "./client";
import { productFamilies, type ProductFamily } from "./families";
import { inventorySelect, sellableFrom } from "./inventory";

/**
 * The cache tags of the storefront, shared with the admin so the code that
 * caches and the code that invalidates cannot drift apart.
 *
 * - catalogue: anything built from products, prices, stock, discounts,
 *   bulbs, categories or specs. For writes that reach many products, or
 *   that change which products exist or are on sale.
 * - product:<code>: one product's page record.
 * - cards:<family>: the cards of one family — its related rail, and (by
 *   nesting) every list that spans families: the shop, home, application
 *   pages and the search index.
 * - cards: every family's cards.
 * - reviews:<code>: one product's review list and distribution.
 */
export const CATALOGUE_TAG = "catalogue";
export const CARDS_TAG = "cards";
export const productTag = (productCode: string) => `product:${productCode.toLowerCase()}`;
export const reviewsTag = (productCode: string) => `reviews:${productCode.toLowerCase()}`;
export const cardsTag = (family: ProductFamily) => `cards:${family.toLowerCase()}`;

/** The most tags one POST to the storefront's /api/revalidate takes. */
export const MAX_REVALIDATE_TAGS = 20;

/** The stock at or below which a card says "few left" (product-card.tsx and buy-box.tsx LOW_STOCK). */
export const CARD_LOW_STOCK = 5;

const familyTags: readonly string[] = productFamilies.map(cardsTag);

/** Tags the admin may invalidate over HTTP. Anything else is refused. */
export function isRevalidatableTag(tag: string): boolean {
  return (
    tag === CATALOGUE_TAG ||
    tag === CARDS_TAG ||
    familyTags.includes(tag) ||
    /^reviews:[a-z0-9._-]{1,120}$/.test(tag) ||
    // Any stored code, not only a well-formed SKU: refusing one tag refuses the whole call.
    /^product:[^\p{Cc},]{1,200}$/u.test(tag)
  );
}

/** The tags to revalidate for one requested tag: "cards" stands for every family's. */
export function expandTag(tag: string): string[] {
  return tag === CARDS_TAG ? [CARDS_TAG, ...familyTags] : [tag];
}

/** What the storefront shows of one ordered product's stock. */
export interface OrderProductStock {
  productId: string;
  sectionType: ProductFamily;
  /** Sellable units of the default variant; null when the product is not tracked. */
  left: number | null;
}

export async function orderStockLevels(orderId: number, db: Db = prisma): Promise<OrderProductStock[]> {
  const items = await db.orderItem.findMany({
    where: { orderId },
    select: {
      product: {
        select: {
          productId: true,
          sectionType: true,
          trackInventory: true,
          variants: { where: { isDefault: true }, select: { inventory: inventorySelect() }, take: 1 },
        },
      },
    },
  });
  return items.map(({ product }) => ({
    productId: product.productId,
    sectionType: product.sectionType,
    left: sellableFrom(product, product.variants[0]?.inventory),
  }));
}

/** Whether a card shows this count ("few left", or "sold out" at 0). */
const shownOnCard = (left: number | null) => left !== null && left <= CARD_LOW_STOCK;

/**
 * What a confirmed order must invalidate: each product's page, which shows
 * the exact stock, and a family's cards only when one of its products is
 * now at or below the "few left" mark.
 */
export function placedOrderTags(after: OrderProductStock[]): string[] {
  const tags = new Set<string>();
  for (const product of after) {
    tags.add(productTag(product.productId));
    if (shownOnCard(product.left)) tags.add(cardsTag(product.sectionType));
  }
  return [...tags];
}

/**
 * What a later stock move (an admin changing an order's status) must
 * invalidate. Only products whose count actually changed. Their family's
 * cards when the count was or is now on show: a cancellation takes a card
 * from "sold out" back to in stock, which the new count alone would miss.
 */
export function stockMoveTags(before: OrderProductStock[], after: OrderProductStock[]): string[] {
  const was = new Map(before.map((product) => [product.productId, product.left]));
  const tags = new Set<string>();
  for (const product of after) {
    const previous = was.get(product.productId) ?? null;
    if (previous === product.left) continue;
    tags.add(productTag(product.productId));
    if (shownOnCard(previous) || shownOnCard(product.left)) tags.add(cardsTag(product.sectionType));
  }
  return [...tags];
}
