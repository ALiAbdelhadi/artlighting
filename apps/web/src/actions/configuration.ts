"use server";

import { cookies } from "next/headers";
import { GUEST_CONFIG_HINT } from "@/components/product/guest-config-hint";
import { auth } from "@/lib/auth-server";
import { limitAction, limitKey } from "@/middleware/ratelimit";
import { ensureGuestToken } from "@/lib/guest-token";
import { productPersonalState, type ProductPersonalState } from "@/lib/product-personal.server";
import { ProductService } from "@/lib/services/product.service";

/**
 * The visitor's configuration for this product, created on first use.
 *
 * Called by the buy box the first time the customer picks an option or
 * orders — not by the page render, which only reads (see
 * lib/configuration.server.ts). Returns just the id: what the page shows
 * already reflects the defaults the new row starts from.
 */
export async function ensureConfiguration(
  productCode: string,
  locale: string,
): Promise<{ id: string; productIp: string | null } | null> {
  if (typeof productCode !== "string" || productCode.length === 0 || productCode.length > 120) return null;
  const { userId } = await auth();
  // Each call can write a row; guests are keyed by IP, so the generous API limit.
  if (!(await limitAction("api", userId))) return null;
  // Anonymous rows are owned through the guest cookie, issued here the
  // first time a guest creates one (anything in it that is not one of our
  // UUIDs is replaced). A signed-in customer's row is owned by the account.
  const guestToken = userId ? null : await ensureGuestToken();

  const product = await ProductService.getLocalizedProductDetail(productCode, locale === "ar" ? "ar" : "en", {
    isActive: true,
  });
  if (!product) return null;

  // A guest's row is owned by a cookie, and a cookie is whatever the caller
  // sends: a new value per call was a new row per call. Writing one is
  // limited per IP and for everyone together; reading the row a guest
  // already has is not, so nobody choosing options is held up.
  const configuration = await ProductService.getOrCreateConfiguration(
    product,
    userId,
    guestToken,
    userId ? undefined : async () => (await limitAction("guestConfig", null)) && (await limitKey("guestConfigGlobal", "all")),
  );
  if (!configuration) return null;
  if (!userId) {
    // Lets the product page ask for this guest's saved options on the next
    // visit (see guest-config-hint.ts). Set once per browser.
    const jar = await cookies();
    if (!jar.has(GUEST_CONFIG_HINT)) {
      jar.set(GUEST_CONFIG_HINT, "1", {
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
      });
    }
  }
  // The row's IP too, so the buy box knows what the server already holds
  // and does not write the same rating straight back.
  return { id: configuration.id, productIp: configuration.productIp ?? null };
}

/**
 * Who is looking at a product page: their saved configuration and their own
 * review. The page itself is prerendered and identical for every visitor;
 * the browser asks for this after it loads (ProductDetail). Streaming it
 * into the page instead made Next send the page's whole payload twice.
 */
export async function productPersonal(productCode: string): Promise<ProductPersonalState | null> {
  if (typeof productCode !== "string" || productCode.length === 0 || productCode.length > 120) return null;
  // A public POST endpoint that reads the database for any product code.
  const { userId } = await auth();
  if (!(await limitAction("read", userId))) return null;
  return productPersonalState(productCode, userId);
}
