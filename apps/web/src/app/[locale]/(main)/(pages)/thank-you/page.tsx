import { ShopRail } from "@/components/shop-rail"
import { RecentlyViewed } from "@/components/recently-viewed"
import { auth } from "@/lib/auth-server"
import { orderForCustomer, toOrderView } from "@/lib/checkout.server"
import { getLocaleFromParams } from "@/lib/i18n/utils"
import { redirect } from "@/i18n/navigation"
import { PagePropsTypes } from "@/types"
import type { Metadata } from "next"
import { pickCheckoutMessages } from "@/i18n/client-messages"
import { NextIntlClientProvider } from "next-intl"
import { getMessages, getTranslations } from "next-intl/server"
import { notFound } from "next/navigation"
import { Suspense } from "react"
import ThankYou from "./thank-you"

// Everything here is the signed-in customer's own order — nothing is shared
// between visitors to prefetch, so this page blocks instead.
export const instant = false

/**
 * After the order. Scoped to the signed-in customer: it found the order by
 * id alone, so any order's address and phone were one URL away.
 */
export default async function Page({ params, searchParams }: PagePropsTypes) {
  const locale = getLocaleFromParams(await params)
  const orderId = Number((await searchParams)?.orderId)

  const { userId } = await auth()
  if (!userId) redirect({ href: "/sign-in", locale })

  const order = await orderForCustomer(orderId, userId!, locale)
  if (!order) notFound()
  // Not confirmed yet: the review step is where it is confirmed.
  if (!order.isCompleted) redirect({ href: `/complete?orderId=${order.id}`, locale })

  const [t, messages] = await Promise.all([
    getTranslations({ locale, namespace: "thankYou" }),
    getMessages({ locale }),
  ])

  return (
    <>
      {/* The thank-you strings are sent only here (see CHECKOUT_NAMESPACES). */}
      <NextIntlClientProvider locale={locale} messages={pickCheckoutMessages(messages)}>
        <ThankYou order={toOrderView(order, locale)} />
      </NextIntlClientProvider>
      <Suspense fallback={null}>
        <ShopRail id="more" locale={locale} title={t("moreTitle")} subtitle={t("moreSub")} hrefLabel={t("moreLink")} />
      </Suspense>
      <RecentlyViewed locale={locale} />
    </>
  )
}

export async function generateMetadata({ params }: PagePropsTypes): Promise<Metadata> {
  const locale = getLocaleFromParams(await params)
  const t = await getTranslations({ locale, namespace: "thankYou" })
  return { title: t("pageTitle"), robots: { index: false, follow: false } }
}
