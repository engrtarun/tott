'use client';

import { useLayoutEffect, useRef } from 'react';
import { gsap, prefersReducedMotion } from '@/lib/gsap';
import type { NextItem, StoryAct } from '@/lib/docs';

export default function WhatsNewStory({
  acts,
  nextItems,
  stats,
}: {
  acts: StoryAct[];
  nextItems: NextItem[];
  stats: { scenes: number; acts: number };
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (prefersReducedMotion()) return;
    const root = rootRef.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      const heroItems = root.querySelectorAll<HTMLElement>('[data-wn-hero]');
      if (heroItems.length > 0) {
        gsap.from(heroItems, {
          y: 16,
          opacity: 0,
          duration: 0.65,
          stagger: 0.08,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      }

      const timeline = root.querySelector<HTMLElement>('.wn-timeline');
      if (progressRef.current && timeline) {
        gsap.fromTo(
          progressRef.current,
          { scaleY: 0 },
          {
            scaleY: 1,
            ease: 'none',
            scrollTrigger: {
              trigger: timeline,
              start: 'top 70%',
              end: 'bottom 80%',
              scrub: true,
            },
          },
        );
      }

      root.querySelectorAll<HTMLElement>('[data-wn-reveal]').forEach((beat) => {
        gsap.from(beat, {
          y: 20,
          opacity: 0,
          duration: 0.55,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: beat,
            start: 'top 88%',
            once: true,
          },
        });
      });
    }, root);

    return () => ctx.revert();
  }, []);

  return (
    <div ref={rootRef}>
      <header className="wn-hero">
        <p className="docs-breadcrumb" data-wn-hero>
          <span>Docs</span>
          <span aria-hidden="true">/</span>
          <span>What&apos;s New</span>
        </p>
        <h1 className="wn-hero-title" data-wn-hero>
          The story so far
        </h1>
        <p className="wn-hero-lede" data-wn-hero>
          A release story in {stats.acts} acts, told in the order it happened.
          Every scene is a real change, with the issue and pull request that
          shipped it.
        </p>
        <div className="docs-meta-row" data-wn-hero>
          <span>{stats.scenes} scenes</span>
          <span>{stats.acts} acts</span>
          <span>December 2026</span>
        </div>
      </header>

      <div className="wn-timeline">
        <div className="wn-track" aria-hidden="true" />
        <div ref={progressRef} className="wn-progress" aria-hidden="true" />
        {acts.map((act) => (
          <section
            key={act.id}
            id={act.id}
            className="wn-act"
            aria-labelledby={`${act.id}-title`}
          >
            <span className="wn-act-marker" aria-hidden="true" />
            <div className="wn-act-heading">
              <p className="wn-act-label">{act.act}</p>
              <h2 id={`${act.id}-title`} className="wn-act-title">
                {act.title}
              </h2>
              <p className="wn-act-lede">{act.lede}</p>
            </div>
            {act.beats.map((beat) => (
              <article
                key={beat.id}
                id={beat.id}
                className="wn-beat"
                data-wn-reveal
              >
                <span className="wn-beat-dot" aria-hidden="true" />
                <p className="wn-scene">{beat.scene}</p>
                <h3 className="wn-beat-title">{beat.title}</h3>
                <div className="wn-body">
                  {beat.body.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                </div>
                <ul className="wn-shipped">
                  {beat.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
                <div className="wn-refs">
                  {beat.refs.map((ref) => (
                    <a
                      key={`${ref.kind}-${ref.number}`}
                      href={ref.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="wn-ref"
                    >
                      {ref.kind === 'PR' ? `PR #${ref.number}` : `Issue #${ref.number}`}
                    </a>
                  ))}
                </div>
              </article>
            ))}
          </section>
        ))}
      </div>

      <section id="whats-next" className="wn-next">
        <h2>Still in the edit</h2>
        <p className="wn-next-intro">
          These issues are open on the board right now. They have not shipped
          yet, and the story stays honest by keeping them visible.
        </p>
        <div className="wn-next-list">
          {nextItems.map((item) => (
            <a
              key={item.number}
              className="wn-next-item"
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="wn-next-head">
                <span className="wn-next-number">#{item.number}</span>
                <span className="wn-next-title">{item.title}</span>
              </span>
              <span className="wn-next-note">{item.note}</span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
