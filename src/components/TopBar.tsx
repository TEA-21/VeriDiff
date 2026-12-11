import { Menu, Upload } from 'lucide-react';

interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
}

interface TopBarProps {
  breadcrumbs: BreadcrumbItem[];
  onOpenUpload: () => void;
  onOpenMobileMenu: () => void;
}

export function TopBar({ breadcrumbs, onOpenUpload, onOpenMobileMenu }: TopBarProps) {
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-zinc-200/80 dark:border-white/[0.07] bg-white/90 dark:bg-[#09090B]/90 backdrop-blur-sm px-4 sm:px-6">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden inline-flex items-center justify-center p-2 -ml-2 text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 rounded-md focus-visible:outline-2 focus-visible:outline-zinc-500"
        >
          <Menu className="h-5 w-5" />
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
          {breadcrumbs.map((crumb, idx) => {
            const isLast = idx === breadcrumbs.length - 1;
            return (
              <span
                key={`${crumb.label}-${idx}`}
                className={`${isLast ? 'flex' : 'hidden sm:flex'} items-center gap-2 min-w-0`}
              >
                {idx > 0 && (
                  <span
                    className="hidden sm:inline text-zinc-300 dark:text-zinc-700 select-none"
                    aria-hidden="true"
                  >
                    /
                  </span>
                )}
                {crumb.onClick && !isLast ? (
                  <button
                    type="button"
                    onClick={crumb.onClick}
                    className="text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 transition-colors truncate whitespace-nowrap focus-visible:outline-2 focus-visible:outline-zinc-500 rounded"
                  >
                    {crumb.label}
                  </button>
                ) : (
                  <span
                    className={`truncate whitespace-nowrap ${
                      isLast
                        ? 'font-medium text-zinc-950 dark:text-zinc-100'
                        : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                  >
                    {crumb.label}
                  </span>
                )}
              </span>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onOpenUpload}
          className="inline-flex items-center gap-2 rounded-md bg-zinc-900 dark:bg-zinc-100 px-3 sm:px-3.5 py-2 text-xs font-medium text-white dark:text-zinc-950 hover:bg-zinc-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-500"
        >
          <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="sm:hidden">Upload</span>
          <span className="hidden sm:inline">Upload JSON Report</span>
        </button>
      </div>
    </header>
  );
}
