'use client';

import { useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';
import { gsap, prefersReducedMotion } from '@/lib/gsap';

/**
 * Site-wide scroll animations. Server sections opt in with attributes:
 *   data-reveal           → fade-up when scrolled into view
 *   data-reveal-stagger   → children fade-up one after another
 * Re-runs on every route change so freshly rendered pages animate too.
 */
export default function ScrollAnimations() {
  const pathname = usePathname();

  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;

    const ctx = gsap.context(() => {
      document.querySelectorAll<HTMLElement>('[data-reveal]').forEach((el) => {
        gsap.from(el, {
          y: 42,
          opacity: 0,
          duration: 0.75,
          ease: 'power3.out',
          scrollTrigger: { trigger: el, start: 'top 92%', once: true },
        });
      });

      document
        .querySelectorAll<HTMLElement>('[data-reveal-stagger]')
        .forEach((el) => {
          if (el.children.length === 0) return;
          gsap.from(el.children, {
            y: 34,
            opacity: 0,
            duration: 0.6,
            stagger: 0.06,
            ease: 'power3.out',
            scrollTrigger: { trigger: el, start: 'top 92%', once: true },
          });
        });
    });

    return () => ctx.revert();
  }, [pathname]);

  return null;
}
