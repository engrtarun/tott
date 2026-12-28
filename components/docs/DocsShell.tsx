'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { DOCS_NAV } from '@/lib/docs';

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <nav aria-label="Docs">
      {DOCS_NAV.map((group) => (
        <div key={group.title} className="docs-sidebar-group">
          <p className="docs-sidebar-group-title">{group.title}</p>
          <ul className="m-0 list-none p-0">
            {group.items.map((item) => {
              const active = pathname === item.href.split('#')[0] && !item.href.includes('#');
              return (
                <li key={item.href} className="m-0 p-0">
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    className={`docs-sidebar-link${active ? ' is-active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <span>{item.title}</span>
                    {item.badge ? (
                      <span className="docs-sidebar-badge">{item.badge}</span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export default function DocsShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const currentLabel =
    pathname === '/docs/whatsnew' ? "What's New" : 'Documentation';

  return (
    <div className="mx-auto flex w-full max-w-[1500px] flex-1">
      <aside className="docs-sidebar hidden border-r border-white/10 lg:block">
        <div className="docs-sidebar-inner">
          <SidebarNav />
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="docs-mobile-bar lg:hidden">
          <button
            type="button"
            className="docs-mobile-trigger"
            onClick={() => setOpen(true)}
            aria-label="Open docs navigation"
            aria-expanded={open}
            aria-controls="docs-mobile-drawer"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
            Docs menu
          </button>
          <span className="truncate font-mono text-[11px] text-[#737373]">
            {currentLabel}
          </span>
        </div>

        {children}
      </div>

      {open ? (
        <div
          id="docs-mobile-drawer"
          className="docs-drawer lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Docs navigation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div className="docs-drawer-panel">
            <div className="mb-5 flex items-center justify-between">
              <span className="text-sm font-semibold tracking-tight text-white">
                TOTT Docs
              </span>
              <button
                type="button"
                className="docs-drawer-close"
                onClick={() => setOpen(false)}
                aria-label="Close docs navigation"
                autoFocus
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <SidebarNav onNavigate={() => setOpen(false)} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
