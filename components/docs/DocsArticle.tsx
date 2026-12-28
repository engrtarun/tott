import type { TocItem } from '@/lib/docs';
import TableOfContents from './TableOfContents';

export default function DocsArticle({
  toc,
  children,
}: {
  toc: TocItem[];
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[1060px] gap-10 px-4 py-8 sm:px-8 lg:px-12 lg:py-12">
      <article className="docs-article docs-prose min-w-0 flex-1">
        <details className="docs-mobile-toc xl:hidden">
          <summary>
            On this page
            <span aria-hidden="true" className="font-mono text-[11px] text-[#737373]">
              +
            </span>
          </summary>
          <ul>
            {toc.map((item) => (
              <li key={item.id}>
                <a href={`#${item.id}`}>{item.label}</a>
              </li>
            ))}
          </ul>
        </details>
        {children}
      </article>
      <TableOfContents items={toc} />
    </div>
  );
}
