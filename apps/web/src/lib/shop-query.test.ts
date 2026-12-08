import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeShopParams, parseShopQuery } from "./shop-query";

test("equivalent URLs share one render key and generate the same filter links", () => {
  assert.deepEqual(
    normalizeShopParams({
      family: ["outdoor,indoor", "outdoor"],
      brand: ["mister-led,balcom", "balcom"],
      page: "01",
      sort: "featured",
      sale: "0",
      utm_source: "campaign",
    }),
    normalizeShopParams({
      brand: "balcom,mister-led",
      family: "indoor,outdoor",
    }),
  );
  assert.deepEqual(
    normalizeShopParams({
      page: "not-a-page",
      sort: "unknown",
      brand: "unknown",
    }),
    {},
  );
});

test("normalization preserves searches, prices and selected page", () => {
  const raw = {
    q: "نجف",
    min: "0100",
    max: "1500.50",
    page: "2",
    sale: "1",
    type: "linear",
  };
  const normalized = normalizeShopParams(raw);
  assert.deepEqual(parseShopQuery(normalized), parseShopQuery(raw));
  assert.deepEqual(normalizeShopParams(normalized), normalized);
});
