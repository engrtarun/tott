import Link from "next/link";
import { pageHref, paginationItems } from "@/lib/pagination";

type PaginationProps = {
  currentPage: number;
  totalPages: number;
};

const boxClass =
  "w-10 h-10 flex items-center justify-center rounded bg-[var(--pagination-bg)] border border-[var(--pagination-border)] text-[var(--foreground)] hover:text-[#ff9800] hover:border-[#ff9800] font-medium transition-colors shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9800]";

/**
 * Number row under the Latest Releases grid: prev arrow, first / neighbours /
 * last with gap markers, next arrow. Page 1 is the homepage itself.
 */
export default function Pagination({ currentPage, totalPages }: PaginationProps) {
  if (totalPages <= 1) return null;

  const items = paginationItems(currentPage, totalPages);

  return (
    <nav aria-label="Latest Releases pagination" className="mt-16 flex items-center justify-center gap-2">
      {currentPage > 1 && (
        <Link
          href={pageHref(currentPage - 1)}
          aria-label="Previous page"
          className={boxClass}
        >
          &lt;
        </Link>
      )}

      {items.map((item, index) =>
        item.kind === "gap" ? (
          <span
            key={`gap-${index}`}
            aria-hidden="true"
            className="w-8 h-10 flex items-center justify-center text-[var(--text-muted)] select-none"
          >
            &hellip;
          </span>
        ) : item.current ? (
          <span
            key={`page-${item.page}`}
            aria-current="page"
            className="w-10 h-10 flex items-center justify-center rounded bg-[#ff9800] text-white font-bold shadow-sm"
          >
            {item.page}
          </span>
        ) : (
          <Link key={`page-${item.page}`} href={item.href} className={boxClass}>
            {item.page}
          </Link>
        ),
      )}

      {currentPage < totalPages && (
        <Link
          href={pageHref(currentPage + 1)}
          aria-label="Next page"
          className={boxClass}
        >
          &gt;
        </Link>
      )}
    </nav>
  );
}
