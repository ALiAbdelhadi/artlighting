import type { AbstractIntlMessages } from "next-intl";

/**
 * The message namespaces the browser needs: those used by Client
 * Components, and by shared components rendered inside one.
 *
 * The root layout used to send every message to the client — ~60 KB of JSON
 * in every page's payload, most of it text only the server ever renders
 * (policies, about, guide, home). `pnpm lint` runs
 * scripts/check-client-namespaces.mjs, which fails if a client component
 * uses a namespace missing here, so the list cannot silently fall behind.
 *
 * One namespace per line, quoted: the check script reads this file.
 */
export const CLIENT_NAMESPACES = [
  "ProductBulbButtons",
  "a11y",
  // The buy box repeats the certification line from the strip under the header.
  "assurance",
  "auth",
  "auth-section",
  "cart",
  "colorTemperature",
  "error",
  "family",
  "footer",
  "header",
  "login",
  "nav",
  "order",
  "pdp",
  "product-card",
  "product-description",
  "product-dialog",
  "product-ip",
  "product-main-info",
  "product-notifications",
  "products",
  "promo",
  "recent",
  "reviews",
  "search",
  "shop",
  "toast",
  // Read by the shared @repo/ui components (the dialog close label), which
  // scripts/check-client-namespaces.mjs does not follow into.
  "ui",
] as const;

/**
 * Namespaces only the checkout steps use: the configure routes (preview,
 * complete, confirm and the steps bar over them) and the thank-you page.
 * Those routes wrap their content in a nested NextIntlClientProvider with
 * pickCheckoutMessages, so every other page does not carry them.
 *
 * A nested provider replaces its parent's messages rather than adding to
 * them, which is why pickCheckoutMessages sends CLIENT_NAMESPACES too.
 * Before using one of these in a component that can render anywhere else
 * (the header, the cart drawer, a shared component), move it up to
 * CLIENT_NAMESPACES: scripts/check-client-namespaces.mjs reads every quoted
 * line of this file, so it counts these as sent and cannot catch that case.
 */
export const CHECKOUT_NAMESPACES = [
  "complete",
  "confirm",
  "preview",
  "steps",
  "thankYou",
] as const;

function pick(messages: AbstractIntlMessages, names: readonly string[]): AbstractIntlMessages {
  return Object.fromEntries(names.filter((name) => name in messages).map((name) => [name, messages[name]]));
}

export function pickClientMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  return pick(messages, CLIENT_NAMESPACES);
}

/** For the nested provider of the checkout routes: CLIENT_NAMESPACES and CHECKOUT_NAMESPACES. */
export function pickCheckoutMessages(messages: AbstractIntlMessages): AbstractIntlMessages {
  return pick(messages, [...CLIENT_NAMESPACES, ...CHECKOUT_NAMESPACES]);
}
