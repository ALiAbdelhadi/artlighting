import { describe, expect, it } from "vitest";
import {
  expandTag,
  isRevalidatableTag,
  placedOrderTags,
  stockMoveTags,
  type OrderProductStock,
} from "./storefront-tags";

const stock = (left: number | null, productId = "MC1-W1"): OrderProductStock => ({
  productId,
  sectionType: "CHANDELIER",
  left,
});

describe("isRevalidatableTag", () => {
  it("takes the tags the admin sends", () => {
    for (const tag of ["catalogue", "cards", "cards:chandelier", "product:mc1-w1", "reviews:mc1-w1"]) {
      expect(isRevalidatableTag(tag)).toBe(true);
    }
  });

  it("refuses anything else", () => {
    for (const tag of ["", "cards:", "cards:garden", "product:", "product:a,b", "session"]) {
      expect(isRevalidatableTag(tag)).toBe(false);
    }
  });

  it("expands cards to every family", () => {
    expect(expandTag("cards")).toEqual(["cards", "cards:indoor", "cards:outdoor", "cards:chandelier"]);
    expect(expandTag("catalogue")).toEqual(["catalogue"]);
  });
});

describe("placedOrderTags", () => {
  it("drops only the product page while the card shows no count", () => {
    expect(placedOrderTags([stock(40), stock(null, "x")])).toEqual(["product:mc1-w1", "product:x"]);
  });

  it("drops the family's cards at the few-left mark", () => {
    expect(placedOrderTags([stock(5)])).toEqual(["product:mc1-w1", "cards:chandelier"]);
  });
});

describe("stockMoveTags", () => {
  it("sends nothing when the move did not change what is sellable", () => {
    expect(stockMoveTags([stock(2)], [stock(2)])).toEqual([]);
  });

  it("leaves the cards alone above the mark", () => {
    expect(stockMoveTags([stock(10)], [stock(14)])).toEqual(["product:mc1-w1"]);
  });

  it("drops the cards when a released order restocks a sold-out card", () => {
    expect(stockMoveTags([stock(0)], [stock(9)])).toEqual(["product:mc1-w1", "cards:chandelier"]);
  });
});
