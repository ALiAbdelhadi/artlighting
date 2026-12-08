import assert from "node:assert/strict";
import { test } from "node:test";
import { PER_PAGE, shopPage, type ShopIndexRow } from "./shop-filter";
import { parseShopQuery, shopLanding } from "./shop-query";

/**
 * Pins what the shop shows for a query. The same function runs on the server
 * (the prerendered landing pages) and in the browser (every filter after
 * that), so a change here changes both; these are the results the shop gave
 * when filtering ran per request on the server.
 */

const row = (id: string, fields: Partial<ShopIndexRow>): ShopIndexRow => ({
  id,
  productId: `jy-${id}`,
  productName: id,
  brand: "balcom",
  sectionType: "INDOOR",
  lightingTypeSlug: "linear",
  lightingTypeName: "Linear lights",
  effectivePrice: "1000.00",
  discount: "0.0000",
  quantity: 5,
  madeToOrder: false,
  featured: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...fields,
});

// In the catalogue's order: featured first, then newest.
const ROWS: ShopIndexRow[] = [
  row("a", { productName: "Linear One", featured: true, createdAt: "2026-01-05T00:00:00.000Z" }),
  row("b", { productName: "COB Spot", lightingTypeSlug: "cob", lightingTypeName: "COB spotlights", effectivePrice: "900.00", discount: "0.2000", quantity: 0, featured: true, createdAt: "2026-01-04T00:00:00.000Z" }),
  row("c", { productName: "Linear Two", effectivePrice: "1500.00", discount: "0.1000", quantity: null, createdAt: "2026-01-08T00:00:00.000Z" }),
  row("d", { productName: "Garden Bollard", sectionType: "OUTDOOR", lightingTypeSlug: "bollard", lightingTypeName: "Bollards", effectivePrice: "3000.00", quantity: 3, madeToOrder: true, createdAt: "2026-01-07T00:00:00.000Z" }),
  row("e", { productName: "Flood 50W", sectionType: "OUTDOOR", lightingTypeSlug: "flood-light", lightingTypeName: "Flood lights", effectivePrice: "800.50", discount: "0.3000", quantity: 2, createdAt: "2026-01-06T00:00:00.000Z" }),
  row("f", { productName: "Crystal Ring", brand: "mister-led", sectionType: "CHANDELIER", lightingTypeSlug: "chandelier", lightingTypeName: undefined, effectivePrice: "15000.00", quantity: 1, createdAt: "2026-01-03T00:00:00.000Z" }),
  row("g", { productName: "Pendant Drop", brand: "mister-led", sectionType: "CHANDELIER", lightingTypeSlug: "pendant", lightingTypeName: "نجف معلّق", effectivePrice: "676.40", discount: "0.0500", quantity: 4, createdAt: "2026-01-02T00:00:00.000Z" }),
];

const shop = (params: Record<string, string>, rows = ROWS, locale = "en") => shopPage(rows, parseShopQuery(params), locale);
const ids = (params: Record<string, string>, rows = ROWS, locale = "en") => shop(params, rows, locale).products.map((card) => card.id);
const counts = (facets: { value: string; count: number }[]) => facets.map((facet) => [facet.value, facet.count]);

test("the bare shop: buyable first, then quote-only, then sold out; facets over everything", () => {
  const result = shop({});
  assert.deepEqual(result.products.map((card) => card.id), ["a", "c", "e", "f", "g", "d", "b"]);
  assert.equal(result.total, 7);
  assert.deepEqual([result.page, result.pageCount], [1, 1]);
  assert.deepEqual(result.priceBounds, { min: 676, max: 15000 });
  assert.deepEqual(counts(result.facets.family), [["INDOOR", 3], ["OUTDOOR", 2], ["CHANDELIER", 2]]);
  assert.deepEqual(counts(result.facets.brand), [["balcom", 5], ["mister-led", 2]]);
  assert.deepEqual(counts(result.facets.type), [["linear", 2], ["cob", 1], ["bollard", 1], ["flood-light", 1], ["chandelier", 1], ["pendant", 1]]);
  // A type without a name in this locale is labelled by its slug.
  assert.deepEqual(result.facets.type.map((facet) => facet.label), ["Linear lights", "COB spotlights", "Bollards", "Flood lights", "chandelier", "نجف معلّق"]);
  assert.equal(result.facets.sale, 4);
});

test("a facet's counts ignore its own selection and follow every other one", () => {
  const chandeliers = shop({ family: "chandelier" });
  assert.deepEqual(chandeliers.products.map((card) => card.id), ["f", "g"]);
  assert.deepEqual(counts(chandeliers.facets.family), [["INDOOR", 3], ["OUTDOOR", 2], ["CHANDELIER", 2]]);
  assert.deepEqual(counts(chandeliers.facets.brand), [["mister-led", 2]]);
  assert.deepEqual(counts(chandeliers.facets.type), [["chandelier", 1], ["pendant", 1]]);
  assert.equal(chandeliers.facets.sale, 1);

  const several = shop({ family: "indoor,outdoor", type: "linear,bollard", brand: "balcom" });
  assert.deepEqual(several.products.map((card) => card.id), ["a", "c", "d"]);
  assert.deepEqual(counts(several.facets.type), [["linear", 2], ["cob", 1], ["bollard", 1], ["flood-light", 1]]);
  assert.deepEqual(counts(several.facets.family), [["INDOOR", 2], ["OUTDOOR", 1]]);
});

test("an option with nothing behind it reads zero, or is not offered at all", () => {
  // A contradiction: no rows, the brand that would add some still offered.
  const none = shop({ family: "chandelier", brand: "balcom" });
  assert.equal(none.total, 0);
  assert.deepEqual(none.products, []);
  assert.deepEqual(counts(none.facets.brand), [["mister-led", 2]]);
  assert.deepEqual(counts(none.facets.family), [["INDOOR", 3], ["OUTDOOR", 2]]);
  assert.deepEqual(none.facets.type, []);
  // The on-sale option is the one that can be shown disabled (count 0).
  assert.equal(shop({ min: "10000" }).facets.sale, 0);
  assert.equal(shop({ min: "10000", sale: "1" }).total, 0);
});

test("each sort orders the whole match", () => {
  assert.deepEqual(ids({ sort: "price-asc" }), ["g", "e", "b", "a", "c", "d", "f"]);
  assert.deepEqual(ids({ sort: "price-desc" }), ["f", "d", "c", "a", "b", "e", "g"]);
  // Ties keep the catalogue's order.
  assert.deepEqual(ids({ sort: "discount" }), ["e", "b", "c", "g", "a", "d", "f"]);
  assert.deepEqual(ids({ sort: "newest" }), ["c", "d", "e", "a", "b", "f", "g"]);
  assert.deepEqual(ids({ sale: "1", sort: "discount" }), ["e", "b", "c", "g"]);
});

test("a price range is inclusive, on the price paid, and never moves the bounds", () => {
  const result = shop({ min: "800", max: "1000", sort: "price-asc" });
  assert.deepEqual(result.products.map((card) => card.id), ["e", "b", "a"]);
  assert.deepEqual(result.priceBounds, { min: 676, max: 15000 });
  assert.deepEqual(ids({ max: "676" }), []);
  assert.deepEqual(ids({ min: "15000" }), ["f"]);
  assert.deepEqual(shopPage([], parseShopQuery({}), "en").priceBounds, { min: 0, max: 0 });
});

test("pages hold PER_PAGE rows and a page past the end is the last one", () => {
  const many = Array.from({ length: PER_PAGE * 2 + 2 }, (_, index) => row(String(index), {}));
  const second = shop({ page: "2" }, many);
  assert.deepEqual([second.page, second.pageCount, second.total], [2, 3, 50]);
  assert.deepEqual(second.products.map((card) => card.id), many.slice(24, 48).map((card) => card.id));
  const past = shop({ page: "99" }, many);
  assert.deepEqual([past.page, past.pageCount, past.products.length], [3, 3, 2]);
  assert.deepEqual([shop({ page: "7" }).page, shop({ page: "7" }).pageCount], [1, 1]);
});

test("search reads the name, the code and the type's name, not the brand", () => {
  assert.deepEqual(ids({ q: "linear" }), ["a", "c"]);
  assert.deepEqual(ids({ q: "LINEAR TWO" }), ["c"]);
  assert.deepEqual(ids({ q: "JY-G" }), ["g"]);
  assert.deepEqual(ids({ q: "bollards" }), ["d"]);
  assert.deepEqual(ids({ q: "نجف" }, ROWS, "ar"), ["g"]);
  assert.deepEqual(ids({ q: "balcom" }), []);
  // Facets narrow with the search like any other filter.
  assert.deepEqual(counts(shop({ q: "linear" }).facets.family), [["INDOOR", 2]]);
});

test("a landing is one family, and at most one described type of that family", () => {
  const landing = (params: Record<string, string>) => {
    const { family, type } = shopLanding(parseShopQuery(params));
    return [family, type?.id];
  };
  assert.deepEqual(landing({}), [null, undefined]);
  assert.deepEqual(landing({ family: "indoor" }), ["INDOOR", undefined]);
  assert.deepEqual(landing({ family: "indoor", type: "linear" }), ["INDOOR", "linear"]);
  assert.deepEqual(landing({ family: "indoor", type: "linear", brand: "balcom", page: "2" }), ["INDOOR", "linear"]);
  assert.deepEqual(landing({ family: "indoor", type: "linear,cob" }), ["INDOOR", undefined]);
  assert.deepEqual(landing({ family: "outdoor", type: "linear" }), ["OUTDOOR", undefined]);
  assert.deepEqual(landing({ family: "indoor", type: "Linear" }), ["INDOOR", undefined]);
  assert.deepEqual(landing({ family: "indoor,outdoor", type: "linear" }), [null, undefined]);
  assert.deepEqual(landing({ type: "linear" }), [null, undefined]);
});
