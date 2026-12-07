import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
    // A list of all locales that are supported
    locales: ['en', 'ar'],
    // Used when no locale matches
    defaultLocale: 'en',
    // Every page URL carries its locale (/en, /ar), so a cookie remembering
    // it adds nothing. Keeping that cookie in step was the only thing the
    // proxy did on a prerendered page for a visitor who had none, so every
    // cookieless bot on /ar ran a function. A path without a locale (/, an
    // old link) is still sent to the language the browser asks for: that
    // reads only the accept-language header, on paths that run the proxy
    // anyway to get their locale prefix.
    localeCookie: false,
});
