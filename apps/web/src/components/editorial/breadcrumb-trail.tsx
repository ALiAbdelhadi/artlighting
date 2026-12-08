import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

export type Crumb = { label: string; href?: string };

/**
 * The visible trail, home first. No translations of its own, so a server
 * page (Breadcrumbs in page-header.tsx) and a client view (the shop, whose
 * trail follows its filters) draw the same one.
 */
export function BreadcrumbTrail({ label, trail, className }: { label: string; trail: Crumb[]; className?: string }) {
  return (
    <nav aria-label={label} className={cn("text-[length:var(--text-xs)] text-muted-foreground", className)}>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {trail.map((crumb, index) => {
          const last = index === trail.length - 1;
          return (
            <li key={`${crumb.label}-${index}`} className="flex items-center gap-2">
              {crumb.href && !last ? (
                <Link href={crumb.href} className="transition-colors duration-[var(--dur-hover)] hover:text-foreground">
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current={last ? "page" : undefined} className={last ? "text-foreground" : undefined}>
                  {crumb.label}
                </span>
              )}
              {!last && <span aria-hidden className="text-border">/</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
