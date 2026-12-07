import Steps from "@/components/steps";
import { pickCheckoutMessages } from "@/i18n/client-messages";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import { ReactNode } from "react";


export default async function ConfigurationLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  // The checkout steps' own strings, sent only here (see CHECKOUT_NAMESPACES).
  const messages = pickCheckoutMessages(await getMessages({ locale }));
  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <Steps />
      {children}
    </NextIntlClientProvider>
  )
}
