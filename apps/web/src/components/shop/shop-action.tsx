import { Link } from "@/i18n/navigation";
import { isShopLanding } from "@/lib/shop-crawl";
import { cn } from "@/lib/utils";
import type { ComponentProps, MouseEvent, ReactNode } from "react";

/** Applies a shop address in the browser: no page load (see ShopExplorer). */
export type ShopGo = (href: string, options?: { top?: boolean }) => void;

/**
 * One press that changes what the shop shows.
 *
 * Where it leads to a landing page (the whole shop, a family, a lighting
 * type) it is a real link to that page: it works without JavaScript, opens
 * in a new tab, and a crawler follows it to a page worth indexing. Anything
 * else (a brand, a price, a sort, a page number) is a button, because there
 * is no page behind it to link to, only this one with a different filter.
 * Either way a plain click is applied in place.
 */
export function ShopAction({
  href,
  go,
  top,
  className,
  children,
  ...aria
}: {
  href: string;
  go: ShopGo;
  /** Back to the top of the list (a page change). */
  top?: boolean;
  className?: string;
  children: ReactNode;
} & Pick<ComponentProps<"button">, "aria-current" | "aria-label">) {
  if (!isShopLanding(href)) {
    return (
      <button type="button" onClick={() => go(href, { top })} className={cn("cursor-pointer", className)} {...aria}>
        {children}
      </button>
    );
  }
  const onClick = (event: MouseEvent) => {
    // A modified click is the browser's: a new tab, a download, a new window.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    go(href, { top });
  };
  return (
    <Link prefetch={false} href={href} onClick={onClick} className={className} {...aria}>
      {children}
    </Link>
  );
}
