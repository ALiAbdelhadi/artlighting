import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import nextConfig from "../../next.config";
import robots from "../app/robots";
import { isKnownPath } from "./known-routes";
import { isShopLanding, LEGACY_SHOP_URLS, SHOP_LANDING_PATHS } from "./shop-crawl";
import { familyHref, setParam, shopHref, shopParams, toggleParam } from "./shop-url";

test("a selection has one address, whatever order it was picked in", () => {
  assert.equal(toggleParam({ family: "indoor", utm_source: "ad" }, "brand", "balcom"),
    toggleParam({ brand: "balcom" }, "family", "indoor"));
  assert.equal(toggleParam({ brand: "balcom" }, "family", "indoor"), "/products/indoor?brand=balcom");
  assert.equal(setParam({ family: "indoor,indoor", page: "9" }, "sort", "featured"), "/products/indoor");
});

test("one family and its described type are the path; the rest is the query string", () => {
  for (const [params, href] of [
    [{}, "/products"],
    [{ family: "indoor" }, "/products/indoor"],
    [{ family: "indoor", type: "linear" }, "/products/indoor/linear"],
    [{ family: "indoor", type: "linear", brand: "balcom", sort: "price-asc", page: "2" }, "/products/indoor/linear?brand=balcom&sort=price-asc&page=2"],
    // Several of either, a type from another family, a type with no page of
    // its own, or a type alone: no path for it, so it stays in the query.
    [{ family: "outdoor,indoor" }, "/products?family=indoor%2Coutdoor"],
    [{ family: "indoor", type: "linear,cob" }, "/products/indoor?type=cob%2Clinear"],
    [{ family: "outdoor", type: "linear" }, "/products/outdoor?type=linear"],
    [{ family: "chandelier", type: "pendant" }, "/products/chandelier?type=pendant"],
    [{ type: "linear" }, "/products?type=linear"],
    [{ sale: "1", sort: "discount" }, "/products?sale=1&sort=discount"],
    [{ q: "نجف" }, `/products?q=${encodeURIComponent("نجف")}`],
  ] as const) {
    assert.equal(shopHref(params), href);
    // And back: the address stands for the same selection.
    assert.equal(shopHref(shopParams(href)), href);
  }
  assert.equal(familyHref("OUTDOOR"), "/products/outdoor");
  assert.equal(familyHref("OUTDOOR", "bollard"), "/products/outdoor/bollard");
  assert.equal(familyHref("CHANDELIER", "pendant"), "/products/chandelier?type=pendant");
});

test("the path and the query string are joined, so an old link loses nothing", () => {
  // What the redirect from ?family=indoor&type=linear,cob leaves behind.
  assert.equal(shopHref(shopParams("/products/indoor?family=indoor&type=linear,cob")), "/products/indoor?type=cob%2Clinear");
  assert.equal(shopHref(shopParams("/products/indoor/linear?family=indoor&type=linear")), "/products/indoor/linear");
  assert.equal(shopHref(shopParams("/products/outdoor?family=indoor&family=outdoor")), "/products?family=indoor%2Coutdoor");
  assert.equal(shopHref(shopParams("/products/indoor/linear?type=cob&brand=balcom&utm_source=ad")), "/products/indoor?brand=balcom&type=cob%2Clinear");
});

test("a key named after an Object member is one more key that is not the shop's", () => {
  for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
    assert.deepEqual(shopParams(`/products?${key}=1`)[key], ["1"]);
    assert.equal(shopHref(shopParams(`/products/indoor?${key}=1&${key}=2&brand=balcom`)), "/products/indoor?brand=balcom");
  }
  assert.equal(shopHref(shopParams("/products?constructor=1&__proto__=1&toString=1")), "/products");
});

test("the landing pages are the only shop paths that exist", () => {
  assert.equal(SHOP_LANDING_PATHS.length, 1 + 3 + 12);
  for (const path of SHOP_LANDING_PATHS) {
    assert.ok(isShopLanding(path), path);
    assert.ok(isKnownPath(path.split("/").slice(1)), path);
  }
  for (const path of ["/products/shelf/all", "/products/unknown", "/products/indoor/bollard", "/products/chandelier/pendant", "/products/indoor/linear/more", "/products/Indoor"])
    assert.equal(isKnownPath(path.split("/").slice(1)), false, path);
});

test("the proxy skips every landing page and still sees every other shop path", () => {
  // Next compiles the matcher at build time, so proxy.ts spells the paths
  // out; this is what keeps that literal in step with SHOP_LANDING_PATHS.
  const source = /source: "(\/\(\(\?!api[^"]+)"/.exec(readFileSync(new URL("../proxy.ts", import.meta.url), "utf8"))![1]!;
  const runsProxy = (path: string) => new RegExp(`^${source.replace(/\\\\/g, "\\")}$`).test(path);
  for (const locale of ["en", "ar"]) {
    for (const path of SHOP_LANDING_PATHS) assert.equal(runsProxy(`/${locale}${path}`), false, path);
    for (const path of ["/products/unknown", "/products/indoor/bollard", "/products/indoor/linear/more", "/products/chandelier/pendant", "/category/balcom"])
      assert.equal(runsProxy(`/${locale}${path}`), true, path);
  }
  assert.equal(runsProxy("/products"), true);
});

test("an old query-string landing redirects to its path, and only a single family and type do", async () => {
  const rules = (await nextConfig.redirects!()).filter((rule) => rule.source === "/:locale(en|ar)/products");
  /** Where next.config.ts sends /en/products?<query>, as Next matches `has`: the whole value, the last of a repeated key. */
  const redirected = (query: string) => {
    const search = new URLSearchParams(query);
    for (const rule of rules) {
      const groups: Record<string, string> = {};
      const matches = (rule.has ?? []).every((has) => {
        const value = has.type === "query" ? search.getAll(has.key).at(-1) : undefined;
        const match = value === undefined ? null : new RegExp(`^${has.value}$`).exec(value);
        Object.assign(groups, match?.groups);
        return match !== null;
      });
      if (matches) return rule.destination.replace(/:(\w+)/g, (_, name: string) => (name === "locale" ? "en" : groups[name]!));
    }
    return null;
  };
  // Every landing page's old address reaches the page itself.
  for (const path of SHOP_LANDING_PATHS.slice(1)) {
    const [family, type] = path.split("/").slice(2);
    assert.equal(redirected(type ? `family=${family}&type=${type}` : `family=${family}`), `/en${path}`);
    assert.equal(redirected(type ? `type=${type}&family=${family}&brand=balcom&page=2` : `sort=newest&family=${family}`), `/en${path}`);
  }
  // Anything else moves no further than its family, or not at all; the
  // query string is passed through, and the page reads it.
  assert.equal(redirected("family=indoor&type=linear,cob"), "/en/products/indoor");
  assert.equal(redirected("family=outdoor&type=linear"), "/en/products/outdoor");
  assert.equal(redirected("family=chandelier&type=pendant"), "/en/products/chandelier");
  for (const query of ["", "family=indoor,outdoor", "family=unknown", "type=linear", "brand=balcom", "sale=1&sort=discount", "q=lamp"])
    assert.equal(redirected(query), null, query);
});

test("robots leaves every landing page crawlable and excludes filter permutations", () => {
  const rules = robots().rules;
  assert.ok(Array.isArray(rules));
  const general = rules.find((rule) => rule.userAgent === "*")!;
  const patterns = (value: string | string[] | undefined) => value ? [value].flat() : [];
  const matchLength = (pattern: string, url: string) => {
    const regex = pattern.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp(`^${regex}`).test(url) ? pattern.length : -1;
  };
  const allowed = (url: string) => Math.max(...patterns(general.allow).map((p) => matchLength(p, url))) >=
    Math.max(...patterns(general.disallow).map((p) => matchLength(p, url)));
  for (const prefix of ["", "/en", "/ar"]) {
    for (const path of SHOP_LANDING_PATHS) {
      assert.ok(allowed(prefix + path), prefix + path);
      for (const query of ["brand=balcom", "family=indoor,outdoor", "family=indoor%2Coutdoor", "type=linear&page=2", "family=indoor&family=outdoor", "q=lamp", "page=9999"])
        assert.equal(allowed(`${prefix}${path}?${query}`), false, `${path}?${query}`);
    }
  }
  assert.ok(allowed("/en/category/balcom/indoor/linear/example"));

  // The old indexed address and where it redirects to (the query string
  // stays on) are both fetchable, exactly: a crawler has to see the 308.
  assert.equal(LEGACY_SHOP_URLS.length, 2 * (SHOP_LANDING_PATHS.length - 1));
  assert.ok(LEGACY_SHOP_URLS.includes("/products?family=indoor&type=linear"));
  assert.ok(LEGACY_SHOP_URLS.includes("/products/indoor/linear?family=indoor&type=linear"));
  assert.ok(LEGACY_SHOP_URLS.includes("/products/chandelier?family=chandelier"));
  for (const prefix of ["", "/en", "/ar"]) {
    for (const url of LEGACY_SHOP_URLS) {
      assert.ok(allowed(prefix + url), prefix + url);
      for (const more of ["&brand=balcom", "&page=2", ",outdoor", "&sort=newest"])
        assert.equal(allowed(prefix + url + more), false, prefix + url + more);
    }
  }
});
