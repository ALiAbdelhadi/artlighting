import assert from "node:assert/strict";
import { test } from "node:test";
import { shelfKeyFor, shelfParams } from "./shop-shelf";

test("one known brand is a shelf, with or without a family and type", () => {
  for (const [params, key] of [
    [{ brand: "balcom" }, "all~balcom"],
    [{ brand: "mister-led", family: "outdoor" }, "outdoor~mister-led"],
    [{ brand: "balcom", family: "indoor", type: "linear", sort: "price-asc", page: "2" }, "indoor--linear~balcom~price-asc~p2"],
  ] as const) {
    assert.equal(shelfKeyFor(params), key);
    assert.deepEqual(shelfKeyFor(shelfParams(key)!), key);
  }
});

test("an unknown or second brand never mints a shelf of its own", () => {
  // Dropped as unknown: the whole shop's shelf, the page a visitor sees today.
  assert.equal(shelfKeyFor({ brand: "unknown" }), "all");
  assert.equal(shelfKeyFor({ brand: "balcom,mister-led" }), null);
  for (const key of ["all~unknown", "all~balcom~mister-led", "all~mister-led~balcom", "all~sale~balcom"]) {
    assert.equal(shelfParams(key), null);
  }
});
