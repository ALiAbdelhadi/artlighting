import { routing } from "@/i18n/routing";
import { shelfKeys, shelfParams } from "@/lib/shop-shelf";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ShopPage, { generateMetadata as shopMetadata } from "../../page";

type Props = { params: Promise<{ locale: string; key: string }> };

// The key picks the whole shelf, so there is no shared part to prefetch, and
// the page is only reached through the proxy rewrite, never a client
// navigation. It blocks instead; every key is still prerendered below.
export const instant = false;

export function generateStaticParams() {
  return routing.locales.flatMap((locale) => shelfKeys().map((key) => ({ locale, key })));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const query = shelfParams((await params).key);
  if (!query) return {};
  return shopMetadata({ params, searchParams: Promise.resolve(query) });
}

export default async function ShelfPage({ params }: Props) {
  const query = shelfParams((await params).key);
  if (!query) notFound();
  return <ShopPage params={params} searchParams={Promise.resolve(query)} />;
}
