# Server-function cost audit — December 2026

Scope: every server-side entry point in the monorepo — `apps/web` (route handlers, proxy, server actions,
data functions, data-reading pages), `apps/admin` (route handlers, server actions, loaders),
`apps/datasheet-worker`, and the packages that touch Prisma or external services.

Why: in the first week of December the `artlighting` Vercel project ran ~$42 of infrastructure — Fast
Origin Transfer 193 GB, Runtime Cache Reads 16.5M, Fluid Active CPU 45 h, 4.3M function invocations. The
earlier pass (uncommitted at the time of writing) already moved header search and recently-viewed to a
prerendered CDN index, made `/products` page/sort/sale variants cached shelves, split `catalogueCards` into
slices, cached the discount query, raised the catalogue cache lifetime to a day and removed the proxy's
locale-cookie matchers. This audit works around those changes.

Method: four read-only audits (web routes/proxy/actions, web data layer, admin, worker + packages + index
review), then the safe fixes applied and checked. The raw per-area reports, with every file:line, are kept
outside the repo in the session notes; this document is the merged result.

Legend — **Sev**: H = moves the bill or is a real defect, M = worth doing, L = minor.
**Status**: ✅ fixed in this pass, 📝 proposal (needs Ali's decision, a migration, an auth change or a
visible UX change), — no action needed.

---

## 1. What actually drives the cost

1. **Every admin save regenerates the whole storefront.** All ~35 admin write paths call
   `revalidateStorefront()` with the default `["catalogue"]` tag (`apps/admin/lib/storefront.ts:21`),
   including every order status change (`apps/admin/app/dashboard/action.ts:49`). The storefront route
   (`apps/web/src/app/api/revalidate/route.ts`) expires it with `expire: 0`, and `isRevalidatableTag`
   (`apps/web/src/lib/cache.server.ts:77`) accepts only `catalogue` and `reviews:*`. So one product edit
   or one order shipped expires every product page in both locales, every shelf, home, the content pages
   with product rails, both search-index files and the sitemap — each regenerated (function run, ~7 DB
   queries, ~3 runtime-cache reads, an ISR write, origin transfer) on its next hit, bots included.
   → ✅ P-W1 (§5).
2. **Product pages revalidated hourly, not daily.** `reviewRows` and `ratingDistribution` used
   `cacheLife("hours")` inside every product page, so each product page (×2 locales) had a one-hour
   lifetime instead of the catalogue's day. → ✅ fixed.
3. **Every review and every low-stock order regenerates every product page.** The related rail reads
   `familyCards`, tagged `cards`; `actions/reviews.ts` revalidates `cards` on each review and a low-stock
   order returns `cards` from `tagsForOrder`. → ✅ P-W2 (§5).
4. **The card query carried a description no card shows.** `catalogueCards` loaded each product's spec
   tree and bulbs to build a one-line description that `ProductCard` stopped rendering (commit 4fa859c). It
   was most of the query, sat in every card cache entry (catalogueCards, familyCards, homeData,
   applicationCards, cached shop views) and shipped in the public `/api/search-index` JSON. → ✅ fixed.
5. **In-memory `"use cache"` on hot paths.** On serverless a plain `"use cache"` entry does not outlive the
   instance (`node_modules/next/dist/docs/01-app/03-api-reference/01-directives/use-cache.md`, "Runtime
   caching considerations"), so `activePromotions` (in the layout of every page, two queries incl. the
   whole product table) and `knownProductCodes` (every product-page generation and every made-up product
   URL a crawler tries) re-queried the database each time. → ✅ moved to `"use cache: remote"`.

Baseline that is already good (verified): the proxy does no I/O (no Upstash, DB or fetch) and skips
prerendered pages for cookieless visitors; Better Auth uses a 5-minute cookie cache and the browser only
asks for a session when the `signed_in` hint exists; no layout reads the session; every admin action and
route handler checks `requirePermission`; admin lists are paginated with whitelisted page sizes.

### Cost of one product-page (re)generation, per locale (before this pass)

DB: knownProductCodes 1 (full scan) + cachedProductDetail 2 + reviewRows 1 + ratingDistribution 1 +
activePromotions 2 = **7 queries**; ~3 runtime-cache reads; one ISR write. Triggered hourly (reviews
lifetime), on every admin write, every review and every low-stock order. After this pass: knownProductCodes
and activePromotions become one shared remote read each (DB only once per day/invalidation), and the
hourly trigger is gone; P-W1 and P-W2 (§5) then narrowed the admin, review and order triggers to the product
and its family.

---

## 2. apps/web

### 2.1 Route handlers and proxy

| function | file:line | DB / external per call | payload | caching | sev | status / fix |
|---|---|---|---|---|---|---|
| POST /api/revalidate | `src/app/api/revalidate/route.ts:33-39`, `src/lib/cache.server.ts:77` | 0 | — | accepts only `catalogue`/`reviews:*`; admin always sends `catalogue` | **H** | 📝 P-W1. Comment "one hour" → "one day" ✅ |
| GET /api/search-index/[locale] | `src/app/api/search-index/[locale]/route.ts` | 0 per request (prerendered; reads catalogueCards on regeneration) | shipped the full ShopCard incl. unused `description`, `effectivePrice`, `featured`, `createdAt`, `lightingTypeSlug` | CDN, tags CATALOGUE+CARDS | M | ✅ publishes `IndexCard` (those fields dropped, `src/lib/search-index.ts` `INDEX_OMITTED`); description gone at the source |
| GET /api/cart/count | `src/app/api/cart/count/route.ts:11-30`; caller `src/components/cart-sidebar.tsx:124-158` | session + 1 Upstash + 1 aggregate | 1 int | private (correct) | M/L — every full page load for signed-in users, again on every drawer close | 📝 P-W6 (skip the refetch on drawer close; drop the limiter on this read) |
| GET/PATCH/DELETE /api/cart | `src/app/api/cart/route.ts`; `src/lib/checkout.server.ts:139-186` | ~9-11 queries incl. `discountsForCart` | `take: 1` image — fine | uncached | L | 📝 P-W7 (read automatic discounts through the cached helper when no coupon) |
| GET /api/orders/[orderId] | `src/app/api/orders/[orderId]/route.ts` | session, 1 Upstash, order+items | — | — | L | 📝 no caller in web or admin; remove |
| /api/auth/[...all] | `src/app/api/auth/[...all]/route.ts` | Better Auth | — | cookie cache 5 min | M (security) | 📝 P-W8: `/sign-in/email` has no Upstash limit (Better Auth's limiter is per-instance memory) |
| sitemap | `src/app/sitemap.ts:64-77` | 1 narrow findMany per regeneration | — | `hours` + CATALOGUE tag | L | — kept at `hours`: on a DB error it caches an empty product list, and a day-long empty sitemap is worse than an hourly query |
| robots, llms.txt | `src/app/robots.ts`, `src/app/llms.txt/route.ts` | 0 | — | static | L | — |
| proxy | `src/proxy.ts:13-55`, matcher `:260-321` | 0 I/O; next-intl + string work | — | — | L | — already lean. 📝 P-W9 (56 prerendered content detail pages still pass through it; proxy bundle pulls ~80 KB of content modules for slug lists) |
| proxy `/` | `src/proxy.ts:14` | 0 | — | each `/` hit is a function run (accept-language redirect) | L | 📝 a config redirect `/` → `/ar` would drop language negotiation (UX) |
| applyRateLimit | `src/middleware/ratelimit.ts` | 1 Upstash | — | — | L | ✅ `if (!rest) return null` guard (no failing call to an empty URL when Upstash is unset) |
| rate limiters | `src/middleware/ratelimit.ts` | — | — | — | L | ✅ removed the unused `search` limiter and the dead `withRateLimit` / `checkRateLimit` helpers |

### 2.2 Server actions

| function | file:line | DB / external per call | frequency | sev | status / fix |
|---|---|---|---|---|---|
| productPersonal | `src/actions/configuration.ts` → `src/lib/product-personal.server.ts` | was 2 session reads + 1 Upstash + config + review lookups | every product view by a signed-in visitor or returning guest | M | ✅ session read once (`productPersonalState(productCode, userId)`) |
| ensureConfiguration | `src/actions/configuration.ts:19-62` | session, 1-3 Upstash, 2 cache reads, find/create | first option pick per product | M | ✅ returns the row's `productIp`, and the buy box (`src/components/product/buy-box.tsx`) records it, so the IP effect no longer writes the rating the new row already holds (one `updateProductIP` action saved per new configuration). 📝 P-W10: it sets cookies, which makes Next re-render the whole product page into the action response once per guest browser |
| updateProductIP | `src/actions/product-ip.ts:21` | session, Upstash, config, product, update | per IP pick | L | ✅ config read narrowed to the five fields used. 📝 P-W11: on Balcom one IP click saves twice (`ip-options.tsx:98` and the buy-box effect) |
| chooseBulb / chooseColorTemp | `src/actions/product-bulb.ts`, `product-color-temp.ts` | session, Upstash, 2-3 queries | per click | L | — (`chooseColorTemp` lacks try/catch; minor) |
| addToCart | `src/actions/cart.ts` | 4-5 queries | per click | L | — |
| saveConfig | `src/actions/save-config.ts:25` | Upstash, session, 3 queries | order-now | L | 📝 rate-limits before reading the session, so signed-in buyers are keyed by IP |
| submitReview / reviewsPage | `src/actions/reviews.ts` | tx of 5 / 3-4 | rare | L | 📝 after submit the client re-fetches a page the action response already carries |
| checkout actions / placeOrder | `src/actions/checkout.ts`, `src/lib/checkout.server.ts:240` | ~8 + tx | per order | L | ✅ user read narrowed to email/name/phone. 📝 `draftsFor` lets a signed-in user order a guest-owned configuration by id (price is recomputed server-side; only option choices leak) |
| saveShippingAddress | `src/lib/checkout.server.ts:354` | full order row read for an existence check | per checkout | L | ✅ `select: { id: true }` |

### 2.3 Data layer and pages

| function | file:line | DB queries | payload | caching | sev | status / fix |
|---|---|---|---|---|---|---|
| reviewRows, ratingDistribution | `src/lib/reviews.server.ts` | 1 each | 10 rows, narrow | was `hours` → every product page hourly | **H** | ✅ `cacheLife("catalogue")`; a new review still drops `reviews:<code>` at once |
| viewerReviewState | `src/lib/reviews.server.ts` | was 2 (cuid lookup + review) | — | per viewer | L/M | ✅ one `findFirst` through the product relation |
| catalogueCards / toCard | `src/lib/shop.server.ts` | 1 big findMany per locale per fill | built an unrendered `description` from the spec tree + bulbs | remote | M | ✅ `specGroups`, `bulbs`, `hNumber` dropped from `cardSelect`; translator and `description` gone; `src/lib/card-description.ts` deleted; `ProductCard` no longer declares `description` |
| cardsByProductIds | `src/lib/shop.server.ts` | — | — | — | L | ✅ deleted (no caller since recently-viewed moved to the CDN index) |
| cachedShop | `src/lib/shop.server.ts` | 0 | — | in-memory cache only ever reached inside `CachedShopView` (`"use cache: remote"`), so it never hits and adds a `discountBoundaries` read per fill | L | ✅ removed; `searchShop` calls `shopResult` directly |
| activePromotions | `src/lib/promotions.server.ts` | 2 (discounts + all active products) | all fields rendered by the promo bar | was in-memory, in the layout of every page | M | ✅ `"use cache: remote"`; product scan also excludes soft-deleted rows (`deletedAt: null`, as the catalogue does) |
| knownProductCodes | `src/lib/services/product.service.ts` | 1 full code scan | — | was in-memory | M | ✅ `"use cache: remote"`; stale "within the hour" comment fixed |
| cachedProductDetail | `src/lib/services/product.service.ts` | 2 | trimmed by `productView` | in-memory, per page generation | L | — |
| shopResult (non-shelf `/products`) | `src/lib/shop.server.ts`, `products/page.tsx` | 0 DB; 1 + families remote reads | cards server-rendered | per request by design | M | 📝 P-W3 (brand shelves) |
| Legacy `/category/<brand>` redirects, about-us brand links | `src/proxy.ts:182`, `about-us/page.tsx:100`, `src/lib/shop-query.ts:98` | per-request render, 2-4 remote reads | — | `?brand=` is never a shelf | M | 📝 P-W3 |
| homeData / applicationCards / familyCards / catalogueIndex | `src/lib/shop.server.ts` | 0 (slices) | — | remote, finite keys | L | — (slimmer through the description fix) |
| catalogueCacheLife | `src/lib/cache.server.ts:121-133` | via discountBoundaries | — | `stale` can drop under 30 s near a discount boundary | L | 📝 P-W5 |
| productPersonalState / findConfiguration | `src/lib/product-personal.server.ts`, `configuration.server.ts` | 1 + reviews | config row needs nearly every column | per viewer | L | — |
| editableConfigurationId + preview page | `src/lib/configuration-access.server.ts`, `preview/[ProductId]/page.tsx:92-94` | preview re-reads the row it just checked | — | dynamic (correct) | L | 📝 return the row for reuse |
| Confirm page address prefill | `confirm/page.tsx:37` | 1 extra query | — | — | L | — kept: the order's own `shippingAddress` is null until the address step, while the customer may already have a saved address from an earlier order, so the query is not a duplicate |
| orderForCustomer | `src/lib/checkout.server.ts:431-453` | 1 `include` | trimmed by `toOrderView` | per checkout view | L | — |
| Root layout client messages | `app/[locale]/layout.tsx:69`, `i18n/client-messages.ts` | — | 25.8 KB en / 35.1 KB ar on every page; checkout-only namespaces ≈ 9 KB / 12 KB | — | L/M | 📝 P-W4 |

---

## 3. apps/admin

Admin traffic is low; priorities are correctness, security and pathological queries.

| function | file:line | DB / external | issue | sev | status / fix |
|---|---|---|---|---|---|
| updateProductGeneral | `lib/actions/products.ts:34-64` | 1 update | raw `data` to `prisma.product.update`: any `product:write` user can POST `price`, `deletedAt`… and bypass `price:write` and PriceHistory | **H** | 📝 P-A1 (needs the product schema widened and the editor retested) |
| updateCategory / createCategory / moveCategory | `lib/actions/categories.ts` | 1-4 | raw `data`; full sibling rows read | M | ✅ zod allow-lists (create: name/slug/parentId; update: name/slug/isActive; no slug regex so existing Arabic slugs still save); `moveCategory` reads narrowed |
| applyBulkPrice | `packages/catalog/src/products.ts:168-205` | 1 + 2 per changed product in one tx (5 s default timeout) | N+1, unbounded ids | H | ✅ one `priceHistory.createMany`; tx timeout 30 s; ids validated (≤ 1000) |
| previewBulkPrice / setProductsTrackInventory / reorderProductImages | `lib/actions/products.ts` | 1 each | unvalidated, unbounded arrays | L | ✅ zod id lists (1000 / 1000 / 500), `track` boolean |
| applyProductsSheet → applyImport | `packages/catalog/src/import-export.ts:281-390` | ~8-14 sequential queries per row, 25 rows per tx, 5 s default timeout | | H | ✅ tx timeout 60 s; the batch's products and translations prefetched in two queries (Map lookups replace two per-row queries). 📝 P-A4 (run large imports as a background job / set `maxDuration`) |
| softDeleteProduct / restoreProduct / createProduct / updateProductPrice | `lib/actions/products.ts` | 1 | returned the full Product row (Decimal `price`) across the action boundary | M | ✅ return `{ id }` / `{ id, productId }` — what callers read |
| addProductImage | `lib/actions/products.ts:311-339` | 2 | arbitrary `url` (later fetched server-side) | M | ✅ https URL or `/` path only, ≤ 1000 chars; alt text ≤ 500; translated error in both `messages/en/products.json` and `messages/ar/products.json` |
| createQuotation / updateQuotation | `lib/actions/quotations.ts:76-91` | loaded every variant of the referenced products; `some()` per line | O(lines × variants) | L | ✅ variants fetched by id into a Map |
| staff actions | `lib/actions/staff.ts` | 2-4 | role/email not validated; full Admin row returned | L | ✅ `z.enum(ADMIN_ROLES)`, `z.email()`, `select: { id: true }`. 📝 last-manager guard on demotion |
| bulk datasheet download | `app/api/products/datasheet/bulk/[jobId]/download/route.ts` | worker proxy | buffered whole ZIP in memory | M | ✅ streams the worker body |
| bulk datasheet routes | `bulk/route.ts`, `bulk/[jobId]/route.ts`, `download/route.ts` | — | 401 for "forbidden" too | L | ✅ 401 unauthenticated / 403 forbidden (client checks `res.ok` only) |
| convertPptxToPdf | `lib/documents/pdf.ts` | worker fetch | no timeout | M | ✅ `AbortSignal.timeout(120_000)` (the worker gives LibreOffice 60 s itself) |
| resolveImageUrl (quotation + datasheet docs) | `packages/datasheet-data/resolve-images.ts:26-77` | fetch per image | fetches any absolute URL from quotation `imageUrl` / product images: SSRF, no byte cap | M | 📝 P-A2 (host allow-list + byte cap) |
| Dashboard home | `app/dashboard/page.tsx:21` | 5 parallel queries | gated only by "is admin": an ENGINEERING user sees revenue, customer count, latest orders | M | 📝 P-A3 |
| Better Auth getSession | `lib/auth.ts`, `lib/auth-server.ts:304` | 1-2 per request | no cookie cache | L | 📝 P-A5 (changes how fast a revoked admin is locked out) |
| changeOrderStatus | `app/dashboard/action.ts:73-109` | tx | no enum/transition check; revalidates the whole catalogue (P-W1) | L | 📝 P-A5 |
| Lists (products, inventory, orders, customers, quotations, discounts) | `app/dashboard/**/page.tsx` | paginated, parallel, no N+1 | discounts page ships every target product id per discount | L | 📝 P-A5 (lazy ids) |
| All other actions and routes | — | — | `requirePermission` everywhere except `setLocale` (cookie only, intended) | — | — |

---

## 4. apps/datasheet-worker and packages

The worker is a separate Docker service: nothing here is on the Vercel bill.

| function | file:line | issue | sev | status / fix |
|---|---|---|---|---|
| zipFiles | `apps/datasheet-worker/src/jobs/zip-files.ts` | zlib level 9 on already-compressed PPTX/PDF; temp dir leaked on error | L | ✅ level 1; temp dir removed on failure |
| POST /jobs | `apps/datasheet-worker/src/server.ts` | duplicate ids rendered twice | M | ✅ ids deduped. No size cap: admin's "all products" run legitimately sends every active product |
| GET /jobs/:id/download | `server.ts` | file stream not closed on client abort | L | ✅ `res.on("close", () => stream.destroy())` |
| job sweep | `apps/datasheet-worker/src/jobs/store.ts` | TTL sweep deleted still-running jobs | L | ✅ queued/running jobs skipped |
| getDatasheetProductData | `packages/datasheet-data/draft.ts` | 2 queries per product (second `productImage.findMany` redundant) | M | ✅ resolver built from the images the draft already loaded |
| POST /convert | `server.ts:28-50` | no concurrency gate (parallel soffice crashes); timeout can orphan `soffice.bin` | M | 📝 P-K1 |
| runBulkJob | `jobs/run-bulk-job.ts` | every built file held in RAM until zip | M | 📝 P-K1 (stream to disk) |
| resolveImageUrl | `packages/datasheet-data/resolve-images.ts` | re-downloads shared images per product (~3 requests per product) | L | 📝 P-K1 (bounded memo) |
| defaultLocation | `packages/catalog/src/inventory.ts:57` | 1 lookup per stock write | L | — left: a cached id would go stale if the row is replaced |
| prisma client | `packages/database/index.ts` | lazy singleton, Neon pooled adapter | — | — |
| discountsForCart, listBulbs, stockFor, movementHistory, previewBulkPrice | `packages/catalog/src/*` | single narrow queries, indexed | — | — |
| pricing, money | `packages/pricing`, `packages/money` | pure, no I/O | — | — |

### Index review (`packages/database/prisma/schema.prisma` vs `add-performance-indexes.sql`)

- No missing index on any hot path. Covered: Review(productId, createdAt), Configuration(productId,
  updatedAt) + userId + guestToken, CartItem(cartId, productId), Discount(isActive, startsAt, endsAt),
  ProductVariant/ProductImage/SpecGroup/SpecItem by parent + position, Session.token.
- Drift: `add-performance-indexes.sql` now holds only three GIN full-text indexes. They are in neither the
  schema nor any migration, and no query uses `to_tsvector`. 📝 P-D1: drop them (if applied on prod) and
  delete the file.
- Redundant indexes (write cost only): Product `[productId]` (dup of `@unique`), Category `[slug]`, Discount
  `[code]`, the translation `(productId, language)` pairs that duplicate their `@@unique`, and ~10
  single-column indexes covered by a composite. 📝 P-D2 (migration).
- Optional, admin-only: `pg_trgm` for `contains` search, Order.orderTimeReceived, Quotation(status,
  createdAt). 📝 P-D3, low value at current size.

---

## 5. Proposals — what was done, what is open

The tables above record the state at the time of the audit; where they say 📝 for an item marked ✅ below,
this section is current. Ordered by expected effect on the bill. Nothing here is deployed.

**Deploy order:** deploy `web` before (or together with) `admin`. The new admin sends `product:` and
`cards:` tags, which the old storefront route refuses (400), leaving pages stale until their daily refresh.

### Storefront

- ✅ **P-W1 (H) Scoped storefront revalidation.** Tags and the order rules moved to
  `packages/catalog/src/storefront-tags.ts`, used by both apps. Single-product writes send
  `product:<code>` + `cards:<family>` (specs, datasheet write-back and a product's bulbs send only
  `product:<code>`: no card shows them). An order status change sends tags only for products whose sellable
  count changed, and their family's cards when the old or new count is at or below "few left", so a
  cancellation that restocks a sold-out card refreshes it. `catalogue` stays for create, delete, restore,
  duplicate, active/brand changes (sitemap, known codes, promo bar), categories, discounts, bulbs, bulk
  price, bulk stock tracking and imports. Not done: coalescing bursts of admin saves (each save is now cheap).
- ✅ **P-W2 (H) Product pages off the `cards` tag.** Family slices are tagged `cards:<family>` and read the
  database themselves; `catalogueCards` is built from them and inherits their tags. Related links stay
  server-rendered. Reviews and low-stock orders drop one family. Checked on the build output: a product
  page carries `catalogue, cards:<family>, product:<code>, reviews:<code>`.
- ✅ **P-W3 (M) Brand shelves.** `?brand=<one known brand>` is a cached shelf on every shelf base (with sort,
  sale and page), so the legacy `/category/<brand>` redirects and the about-us links no longer render per
  request. URLs, canonical and noindex are unchanged. Unknown brands create no cache entry; both brands
  together still render per request. Checked on a production build: rewrite, `s-maxage=86400`, cache hit.
- ✅ **P-W4 (L/M) Checkout-only messages.** `complete`, `confirm`, `preview`, `steps` and `thankYou` are sent only
  to the checkout routes through a nested provider (about 8 KB en / 10 KB ar off every other page; checkout
  pages carry the base messages twice). `check-client-namespaces` cannot flag a future outside use of these five.
- ✅ **P-W5 (L)** `catalogueCacheLife` returns a constant 30 s `stale`, so an entry near a discount boundary stays
  in prerenders.
- ✅ / — **P-W6 (L)** The cart drawer no longer re-counts when it closes after loading its lines. The Upstash
  limiter on `/api/cart/count` stays: removing it would weaken a check.
- ✅ **P-W7 (L)** The cart drawer prices automatic discounts from a cached, `catalogue`-tagged snapshot, applying
  the date window per request. A live rule with a usage limit, a typed coupon and order placement all read the
  database as before. Tests in `packages/catalog/src/discounts.test.ts`. The snapshot lives at most five
  minutes, so a lost admin revalidation call cannot keep the drawer and the order apart for long.
- ✅ **P-W8 (M, auth)** `POST /api/auth/sign-in/*` is limited per IP by the shared Upstash `auth` limiter.
  Sign-up and password-reset mail already used the stricter `authEmail` limiter. Customers behind one
  carrier address share the 10-per-minute bucket; raise it in `ratelimit.ts` if real sign-ins hit it.
- — **P-W9 (L)** Proxy matcher for content detail pages. Not worth the upkeep with every content slug change.
- — **P-W10 (L)** Guest cookies from a route handler. Not done: the re-render happens once per guest browser,
  and a route handler would give up the server action's built-in origin check on a path that owns guest rows.
- ✅ **P-W11 (L)** An IP pick saves once (`ip-options.tsx` saves; the buy box only corrects a row before the
  customer has picked).
- ✅ **Other web:** dead `/api/orders/[orderId]` removed; `saveConfig` reads the session before the rate
  limit; "order now" refuses a configuration the visitor does not own (guest rows by their cookie).
  — Not done: limiting `/preview` only for visitors with an identity (anonymous visitors still reach the
  database there); the client refresh after `submitReview` (the action response cannot replace it); the `/`
  language redirect (a config redirect would drop language negotiation).

### Admin, worker, database

- ✅ **P-A1 (H, auth)** `updateProductGeneral` parses a strict allow-list of exactly the editor's fields, so
  price only changes through `price:write`. `upsertProductTranslation` had the same hole (a nested write
  through the relation reached the product) and is allow-listed too. A stored datasheet link that is not
  `http(s)://` or `/…` now has to be corrected before the product saves.
- ✅ **Found in review, fixed:** a returning visitor's saved IP rating was overwritten with the base rating
  when the page adopted it (older than this pass); a failed IP pick left the buy box's correcting save off;
  two overlapping cart loads could leave a stale badge; a pasted product image URL now has to be Cloudinary
  or a site path, the only ones the storefront and the documents can show.
- ✅ **P-A2 (M, security)** Server-side image fetches are limited to `res.cloudinary.com` and the
  `STOREFRONT_BASE_URL` host (each redirect hop checked), capped at 15 MB; quotation `imageUrl` must be
  http(s) or a path.
- ✅ **P-A3 (M, auth)** Dashboard order and revenue figures need `order:read`, the customer count
  `customer:read`; they are not queried otherwise.
- ✅ **P-A4 (L)** `maxDuration = 300` on the products page (the import action), the datasheet route and the
  quotation document route. No background-job system.
- ✅ / — **P-A5 (L)** The last manager who can still sign in cannot be demoted or revoked (transaction-scoped
  advisory lock), and `changeOrderStatus` rejects values outside `OrderStatus`. No status transition rules were
  invented. Not done: an admin session cookie cache (it would delay revocation), lazy discount ids (needs a new
  action and loading state) and tying the upload folder to the saved SKU (the editor signs with the form's SKU).
- ✅ / — **P-K1 (M, worker)** One conversion gate for `/convert` and bulk jobs, a timeout kills the whole soffice
  process group, and bulk files are written to disk before zipping. Not done: an image memo (small, unmeasured
  gain). The worker is deployed separately from the two Vercel projects.
- ✅ **P-D1/D2 (L)** Applied to production on 2026-12-07:
  `packages/database/prisma/migrations/20261207120000_drop_redundant_indexes/migration.sql` dropped 21
  indexes covered by a unique or composite index (183 → 162 indexes, none of the 21 left, migration status up
  to date). Its three full-text drops are `IF EXISTS` and did not exist on production. `schema.prisma` matches
  and `add-performance-indexes.sql` is deleted.
- — **P-D3 (L)** Optional `pg_trgm` and ordering indexes. Not done: low value at current size.

---

## 6. Checks run

2026-12-07, after the open proposals:

- `tsc --noEmit`: apps/web, apps/admin, apps/datasheet-worker, packages/catalog, packages/datasheet-data,
  packages/database — pass.
- ESLint: 0 errors (apps/web 39 warnings, apps/admin 12, packages/catalog 2, worker 5).
- packages/catalog `vitest`: 150 pass. apps/web `node --import tsx --test src/lib/*.test.ts`: 15/15.
  `check-client-namespaces`, admin `check-messages` and `check-action-guards` — pass.
- `next build --webpack`: apps/web 224/224 (two product pages retried after a Neon `P2028` timeout, as
  before) and apps/admin — pass. Turbopack `next build` still panics here ("binding to a port"); run it from
  a normal terminal to confirm that path.
- Local servers, development database: `/api/revalidate` refuses a missing or wrong secret (401) and an
  unknown tag (400) and accepts `product:`, `cards:`, `reviews:` and `catalogue`; sign-in answers 429 after
  repeated tries from one address; brand shelves are rewritten, filtered correctly and served from cache on a
  production build; the cached discount snapshot fills with its dates intact; the staff advisory lock runs.
- Production data, read-only: 228 product images (all Cloudinary or site paths), 135 products with no stored
  datasheet link and no field outside the new bounds, no quotation line pictures. Nothing to fix.
- Independent review of the money, auth, shelf and message changes: no bugs; the staff email case and the
  discount snapshot lifetime were fixed from it.
- Not exercised: the admin screens (no sign-in available here), a real "order now" (it writes; the ownership
  rule was checked in code), the cart drawer for a signed-in customer, and the preview/confirm/complete
  screens with a saved configuration.
