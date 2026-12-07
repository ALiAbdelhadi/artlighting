"use server";

import { prisma } from "@repo/database";
import { requirePermission } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { revalidateStorefront } from "@/lib/storefront";
import { z } from "zod";
import { run } from "./result";

// Runtime allow-lists: a server action is a public endpoint, so the TS types
// on its arguments are not enforced, and passing them straight to Prisma
// would let any column (parentId, order, ...) be written. No slug pattern:
// slugs already in use are not all ASCII, and the form sends them as typed.
const categoryText = z.string().min(1).max(200);

const createCategorySchema = z.object({
  name: categoryText,
  slug: categoryText,
  parentId: z.string().min(1).max(64).nullable().optional(),
});

const updateCategorySchema = z.object({
  name: categoryText.optional(),
  slug: categoryText.optional(),
  isActive: z.boolean().optional(),
});

export async function createCategory(data: {
  name: string;
  slug: string;
  parentId?: string | null;
}) {
  return run(async () => {
    await requirePermission("category:write");
    const input = createCategorySchema.parse(data);
    const count = await prisma.category.count({ where: { parentId: input.parentId ?? null } });
    const category = await prisma.category.create({
      data: { name: input.name, slug: input.slug, parentId: input.parentId ?? null, order: count },
    });
    revalidateStorefront();
    revalidatePath("/dashboard/categories");
    return category;
  });
}

export async function updateCategory(
  categoryId: string,
  data: { name?: string; slug?: string; isActive?: boolean }
) {
  return run(async () => {
    await requirePermission("category:write");
    const category = await prisma.category.update({
      where: { id: categoryId },
      data: updateCategorySchema.parse(data),
    });
    revalidateStorefront();
    revalidatePath("/dashboard/categories");
    return category;
  });
}

/**
 * Moves a category up or down among its siblings (same parentId), swapping
 * `order` values. Plain up/down controls rather than mouse drag-and-drop —
 * no drag library was already present in this app, and adding one blind
 * (untested drag interactions) was a worse tradeoff than an accessible,
 * unambiguous control that does the same job.
 */
export async function moveCategory(categoryId: string, direction: "up" | "down") {
  return run(async () => {
    await requirePermission("category:write");

    const category = await prisma.category.findUniqueOrThrow({
      where: { id: categoryId },
      select: { id: true, order: true, parentId: true },
    });
    const siblings = await prisma.category.findMany({
      where: { parentId: category.parentId },
      orderBy: { order: "asc" },
      select: { id: true, order: true },
    });

    const index = siblings.findIndex((s) => s.id === categoryId);
    const swapWith = direction === "up" ? siblings[index - 1] : siblings[index + 1];
    if (!swapWith) return category;

    await prisma.$transaction([
      prisma.category.update({ where: { id: category.id }, data: { order: swapWith.order } }),
      prisma.category.update({ where: { id: swapWith.id }, data: { order: category.order } }),
    ]);

    revalidateStorefront();
    revalidatePath("/dashboard/categories");
    return category;
  });
}
