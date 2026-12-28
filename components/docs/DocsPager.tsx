import Link from 'next/link';

type PagerLink = {
  href: string;
  title: string;
};

export default function DocsPager({
  prev,
  next,
}: {
  prev?: PagerLink;
  next?: PagerLink;
}) {
  if (!prev && !next) return null;

  return (
    <nav className="docs-pager" aria-label="Docs pages">
      {prev ? (
        <Link href={prev.href} className="docs-pager-link">
          <span className="docs-pager-label">Previous</span>
          <span className="docs-pager-title">{prev.title}</span>
        </Link>
      ) : null}
      {next ? (
        <Link href={next.href} className="docs-pager-link is-next">
          <span className="docs-pager-label">Next</span>
          <span className="docs-pager-title">{next.title}</span>
        </Link>
      ) : null}
    </nav>
  );
}
