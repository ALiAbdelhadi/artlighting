import { computePricing } from "@repo/pricing";
import { describe, expect, it } from "vitest";
import type { Db } from "./client";
import {
  automaticDiscountsFrom,
  claimRefusal,
  discountsForCart,
  discountsForCartDisplay,
  toPricingRule,
} from "./discounts";

/**
 * What a held discount needs when the customer confirms. The hold itself
 * (at placement) claims nothing, so these limits are only ever checked here.
 */
const open = { usageLimit: null, usageCount: 0, perCustomerLimit: null, isActive: true };

describe("claiming a held discount on confirmation", () => {
  it("claims an active discount with uses left", () => {
    expect(claimRefusal(open, 0)).toBeNull();
    expect(claimRefusal({ ...open, usageLimit: 10, usageCount: 9 }, 0)).toBeNull();
  });

  it("refuses one that was deleted or switched off after the order was placed", () => {
    expect(claimRefusal(undefined, 0)).toMatch(/no longer exists/);
    expect(claimRefusal({ ...open, isActive: false }, 0)).toMatch(/deactivated/);
  });

  it("refuses the use after the last, whoever placed their order first", () => {
    expect(claimRefusal({ ...open, usageLimit: 10, usageCount: 10 }, 0)).toMatch(/usage limit/);
  });

  it("counts only this customer's confirmed uses against their limit", () => {
    // usedByCustomer comes from confirmed orders only: an abandoned order
    // that held the coupon leaves it at 0, so the customer can still use it.
    expect(claimRefusal({ ...open, perCustomerLimit: 1 }, 0)).toBeNull();
    expect(claimRefusal({ ...open, perCustomerLimit: 1 }, 1)).toMatch(/already used/);
  });
});

/**
 * The cart drawer prices with automatic discounts read earlier (a cached
 * snapshot) instead of reading them on every request. These hold it to the
 * database read it replaces: the same rules at every instant, and the
 * database itself wherever a copy could be out of date.
 */
type Row = Parameters<typeof toPricingRule>[0];

const START = new Date("2026-12-10T00:00:00.000Z");
const END = new Date("2026-12-20T00:00:00.000Z");

function row(id: string, over: Partial<Row> = {}): Row {
  return {
    id,
    name: id,
    type: "PERCENTAGE",
    mode: "AUTOMATIC",
    scope: "FAMILIES",
    rate: "0.3",
    amount: null,
    code: null,
    minOrderValue: null,
    usageLimit: null,
    perCustomerLimit: null,
    usageCount: 0,
    stackable: false,
    priority: 0,
    startsAt: null,
    endsAt: null,
    isActive: true,
    products: [],
    categories: [],
    families: [{ family: "CHANDELIER" }],
    ...over,
  };
}

type Where = { [key: string]: unknown };

/** Just enough of Prisma's filter to run the where discountsForCart builds. */
function matches(record: Where, where: Where): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return (condition as Where[]).some((branch) => matches(record, branch));
    if (key === "AND") return (condition as Where[]).every((branch) => matches(record, branch));
    const value = record[key] as Date | null;
    if (condition !== null && typeof condition === "object") {
      // SQL: a comparison with null is never true.
      if ("lte" in condition) return value !== null && value <= (condition.lte as Date);
      if ("gt" in condition) return value !== null && value > (condition.gt as Date);
      throw new Error(`Unhandled filter on ${key}`);
    }
    return value === condition;
  });
}

function database(rows: Row[]) {
  let reads = 0;
  const db = {
    discount: {
      findMany: async ({ where }: { where: Where }) => {
        reads += 1;
        return rows.filter((record) => matches(record as unknown as Where, where));
      },
    },
  } as unknown as Db;
  return { db, reads: () => reads };
}

const ms = (date: Date, offset: number) => new Date(date.getTime() + offset);

const RULES = [
  row("always"),
  row("scheduled", { startsAt: START, endsAt: END, rate: "0.5" }),
  row("starts-only", { startsAt: START, scope: "CART", families: [], type: "FIXED", rate: null, amount: "50" }),
  row("ends-only", { endsAt: END, scope: "PRODUCTS", families: [], products: [{ productId: "p-strip" }], rate: "0.13" }),
  row("min-order", { scope: "CART", families: [], minOrderValue: "5000", rate: "0.05", stackable: true }),
  row("per-customer", { scope: "CART", families: [], perCustomerLimit: 1, rate: "0.02", stackable: true }),
  row("switched-off", { isActive: false, rate: "0.9" }),
  row("coupon", { mode: "COUPON", code: "SAVE10", scope: "CART", families: [], rate: "0.1" }),
];

const CART = [
  { id: "a", productId: "p-chandelier", categoryIds: ["c1"], family: "CHANDELIER" as const, unitPrice: "3000.00", quantity: 1 },
  { id: "b", productId: "p-strip", categoryIds: ["c2"], family: "INDOOR" as const, unitPrice: "450.00", quantity: 3 },
];

describe("automatic discounts from a snapshot", () => {
  // One millisecond either side of each boundary, and the boundary itself.
  const instants = [START, END].flatMap((edge) => [ms(edge, -1), edge, ms(edge, 1)]);

  it("gives the rules the database gives, at every start and end", async () => {
    const { db } = database(RULES);
    const snapshot = await discountsForCart(null, db, { at: null });

    for (const at of instants) {
      const fromDatabase = await discountsForCart(null, db, { at });
      expect(automaticDiscountsFrom(snapshot, at)).toEqual(fromDatabase);
    }
    // Start is inclusive, end is exclusive, as in liveDiscountWindow.
    const ids = (at: Date) => automaticDiscountsFrom(snapshot, at)!.map((rule) => rule.id);
    expect(ids(ms(START, -1))).not.toContain("scheduled");
    expect(ids(START)).toContain("scheduled");
    expect(ids(ms(END, -1))).toContain("ends-only");
    expect(ids(END)).not.toContain("ends-only");
  });

  it("prices a cart to the same result, with a minimum and a per-customer limit in play", async () => {
    const { db } = database(RULES);
    const snapshot = await discountsForCart(null, db, { at: null });

    for (const at of instants) {
      for (const redemptions of [{}, { "per-customer": 1 }] as Record<string, number>[]) {
        for (const quantity of [1, 2]) {
          const input = {
            lines: CART.map((line) => ({ ...line, quantity: line.quantity * quantity })),
            customer: { userId: "u1", redemptionsByDiscountId: redemptions },
            now: at,
          };
          const shown = computePricing({ ...input, discounts: automaticDiscountsFrom(snapshot, at)! });
          const charged = computePricing({ ...input, discounts: await discountsForCart(null, db, { at }) });
          expect(shown).toEqual(charged);
          // Not equal because nothing applied: the chandelier always has a rule.
          expect(shown.applied.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it("uses a snapshot taken before a discount started, without reading again", async () => {
    const { db, reads } = database(RULES);
    const snapshot = await discountsForCart(null, db, { at: null });
    const before = reads();

    const rules = await discountsForCartDisplay(async () => snapshot, db, START);
    expect(rules.map((rule) => rule.id)).toContain("scheduled");
    expect(reads()).toBe(before);
  });

  it("never offers a coupon or a switched-off rule, even from a wrong snapshot", async () => {
    const { db } = database(RULES);
    // Every row, as no real snapshot holds them.
    const everything = [
      ...(await discountsForCart("SAVE10", db, { at: null })),
      toPricingRule(RULES.find((rule) => rule.id === "switched-off")!),
    ];
    const ids = automaticDiscountsFrom(everything, START)!.map((rule) => rule.id);
    expect(ids).not.toContain("coupon");
    expect(ids).not.toContain("switched-off");
  });

  it("reads the database when a live rule has a usage limit", async () => {
    const limited = row("limited", { usageLimit: 5, usageCount: 4 });
    const { db, reads } = database([row("always"), limited]);
    const snapshot = await discountsForCart(null, db, { at: null });
    expect(automaticDiscountsFrom(snapshot, START)).toBeNull();

    // An order is confirmed after the snapshot was taken: the last use is gone.
    limited.usageCount = 5;
    const before = reads();
    const rules = await discountsForCartDisplay(async () => snapshot, db, START);
    expect(reads()).toBe(before + 1);
    expect(rules.find((rule) => rule.id === "limited")?.usageCount).toBe(5);

    const priced = computePricing({ lines: CART, discounts: rules, now: START });
    expect(priced.rejected).toContainEqual(
      expect.objectContaining({ discountId: "limited", reason: "usage_limit_reached" }),
    );
  });

  it("keeps the snapshot while the limited rule is outside its window", async () => {
    const { db, reads } = database([row("always"), row("later", { usageLimit: 5, startsAt: START })]);
    const snapshot = await discountsForCart(null, db, { at: null });
    const before = reads();

    expect((await discountsForCartDisplay(async () => snapshot, db, ms(START, -1))).map((rule) => rule.id)).toEqual(["always"]);
    expect(reads()).toBe(before);
    await discountsForCartDisplay(async () => snapshot, db, START);
    expect(reads()).toBe(before + 1);
  });
});

describe("a typed coupon", () => {
  it("is read from the database with the automatic rules, whatever its dates", async () => {
    const expired = row("old-code", { mode: "COUPON", code: "OLD", scope: "CART", families: [], endsAt: START });
    const { db } = database([...RULES, expired]);

    const rules = await discountsForCart(" save10 ", db, { at: START });
    expect(rules.map((rule) => rule.id)).toContain("coupon");
    expect(rules.map((rule) => rule.id)).not.toContain("old-code");
    expect(rules.map((rule) => rule.id)).not.toContain("switched-off");

    // An expired code is loaded so the customer is told why, not "unknown".
    const old = await discountsForCart("OLD", db, { at: END });
    const priced = computePricing({ lines: CART, discounts: old, coupon: "OLD", now: END });
    expect(priced.rejected).toContainEqual(expect.objectContaining({ discountId: "old-code", reason: "expired" }));
  });

  it("is not loaded when none was typed", async () => {
    const { db } = database(RULES);
    expect((await discountsForCart(null, db, { at: START })).map((rule) => rule.id)).not.toContain("coupon");
  });
});
