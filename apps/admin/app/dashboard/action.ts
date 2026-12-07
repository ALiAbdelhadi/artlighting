"use server";

import { requirePermission } from "@/lib/auth";
import { ActionError, run } from "@/lib/actions/result";
import { InsufficientStockError, orderStockLevels, stockMoveTags, syncOrderStock } from "@repo/catalog";
import { OrderStatus, prisma } from "@repo/database";
import { getTranslations } from "next-intl/server";
import { revalidateStorefront } from "@/lib/storefront";
import { z } from "zod";

// The status arrives from the browser; the TS type on the argument is not a
// runtime check. Only which value is allowed is checked here: which status
// may follow which is the business's call and is not enforced.
const statusSchema = z.enum(OrderStatus);

/**
 * Changes an order's status, and moves its stock with it.
 *
 * This was a bare update: an order could be marked shipped, cancelled or
 * refunded and the stock counts never heard. Now the status and the stock
 * change in one transaction — shipping takes the units out of the building,
 * cancelling an unshipped order gives its reservation back — and a change
 * the stock cannot cover is refused, saying which SKU and by how much,
 * rather than recorded against units that are not there.
 *
 * A draft the customer never confirmed holds no stock, so only a confirmed
 * order's status moves any.
 */
export const changeOrderStatus = async ({
  id,
  newStatus,
}: {
  id: number;
  newStatus: OrderStatus;
}) =>
  run(async () => {
    // Server actions are public POST endpoints: authorize on every call.
    const admin = await requirePermission("order:write");
    const status = statusSchema.parse(newStatus);

    try {
      const tags = await prisma.$transaction(
        async (tx) => {
          const order = await tx.order.update({
            where: { id },
            data: { status },
            select: { isCompleted: true },
          });
          if (!order.isCompleted) return [];
          const before = await orderStockLevels(id, tx);
          await syncOrderStock(id, status, admin.id, tx);
          return stockMoveTags(before, await orderStockLevels(id, tx));
        },
        { timeout: 20_000 },
      );
      // Only what changed what is sellable: shipping reserved units does
      // not, so most status changes refresh nothing.
      revalidateStorefront(tags);
    } catch (error) {
      if (error instanceof InsufficientStockError) {
        const t = await getTranslations("Orders");
        throw new ActionError(
          t("insufficientStock", { sku: error.sku, requested: error.requested, available: error.available }),
        );
      }
      throw error;
    }
  });
