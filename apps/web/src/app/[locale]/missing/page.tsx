import { getLocaleFromParams } from "@/lib/i18n/utils";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";

type Props = { params: Promise<{ locale: string }> };

/**
 * The site's 404 page as a prerendered page of its own.
 *
 * The proxy answers every path it knows is not a page with this one (see
 * missingPath in src/proxy.ts). The catch-all route renders the same thing,
 * but per request, by a function: its path cannot be known at build. A
 * scanner or a bot walking made-up URLs was a function run and a full render
 * for each; served from here it costs what any static page costs.
 *
 * notFound() at build is what gives the stored page its 404 status and the
 * locale's not-found page as its body.
 */
export default async function Missing({ params }: Props) {
  setRequestLocale(getLocaleFromParams(await params));
  notFound();
}
