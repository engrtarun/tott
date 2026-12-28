import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  DOCS_NAV,
  DOCS_TOC,
  WHATS_NEW_ACTS,
  WHATS_NEW_NEXT,
  WHATS_NEW_TOC,
} from "../lib/docs.ts";

function read(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("docs routes and shared components exist", () => {
  const files = [
    "app/docs/layout.tsx",
    "app/docs/page.tsx",
    "app/docs/docs.css",
    "app/docs/whatsnew/page.tsx",
    "components/docs/DocsShell.tsx",
    "components/docs/DocsArticle.tsx",
    "components/docs/TableOfContents.tsx",
    "components/docs/DocsPager.tsx",
    "components/docs/WhatsNewStory.tsx",
  ];
  for (const file of files) {
    assert.ok(
      existsSync(new URL(`../${file}`, import.meta.url)),
      `${file} should exist`,
    );
  }
});

test("docs page renders every section and matches sidebar anchors", () => {
  const page = read("app/docs/page.tsx");
  for (const item of DOCS_TOC) {
    assert.match(page, new RegExp(`id="${item.id}"`), `missing section ${item.id}`);
  }

  const hashLinks = DOCS_NAV.flatMap((group) => group.items)
    .map((item) => item.href.split("#")[1])
    .filter((id): id is string => Boolean(id));
  for (const id of hashLinks) {
    assert.ok(
      DOCS_TOC.some((item) => item.id === id),
      `sidebar anchor #${id} needs a DOCS_TOC entry`,
    );
  }

  assert.ok(page.includes("href: '/docs/whatsnew'"), "docs pager links to What's New");
  assert.ok(page.includes("DocsArticle toc={DOCS_TOC}"));
});

test("whatsnew acts, beats and next items stay connected to real references", () => {
  assert.equal(WHATS_NEW_ACTS.length, 4);
  const beats = WHATS_NEW_ACTS.flatMap((act) => act.beats);
  assert.equal(beats.length, 10);
  assert.equal(WHATS_NEW_TOC.length, WHATS_NEW_ACTS.length);

  for (const act of WHATS_NEW_ACTS) {
    assert.ok(act.act.trim().length > 0);
    assert.ok(act.title.trim().length > 0);
    assert.ok(act.lede.trim().length > 0);
    assert.ok(act.beats.length > 0, `${act.id} needs at least one beat`);
    assert.ok(
      WHATS_NEW_TOC.some((item) => item.id === act.id),
      `TOC missing ${act.id}`,
    );
  }

  for (const beat of beats) {
    assert.ok(beat.scene.trim().length > 0);
    assert.ok(beat.title.trim().length > 0);
    assert.ok(beat.body.length > 0);
    assert.ok(beat.details.length > 0);
    assert.ok(beat.refs.length > 0);
    for (const ref of beat.refs) {
      assert.ok(Number.isInteger(ref.number) && ref.number > 0);
      assert.ok(
        ref.href.startsWith("https://github.com/engrtarun/tott/"),
        `unexpected ref ${ref.href}`,
      );
    }
  }

  assert.ok(WHATS_NEW_NEXT.length >= 5);
  assert.equal(
    new Set(WHATS_NEW_NEXT.map((item) => item.number)).size,
    WHATS_NEW_NEXT.length,
  );
  for (const item of WHATS_NEW_NEXT) {
    assert.ok(item.title.trim().length > 0);
    assert.match(item.href, /\/issues\/\d+$/);
  }

  const page = read("app/docs/whatsnew/page.tsx");
  assert.ok(page.includes("<WhatsNewStory"));
  assert.ok(page.includes("toc={WHATS_NEW_TOC}"));
  assert.ok(page.includes("nextItems={WHATS_NEW_NEXT}"));
  assert.ok(page.includes("href: '/docs'"));
});

test("header exposes What's New on desktop and mobile without a Docs link", () => {
  const header = read("components/Header.tsx");
  assert.ok(header.includes("href: '/docs/whatsnew'"), "mobile whatsnew link");
  assert.ok(!header.includes("href: '/docs'"), "no mobile docs link");
  assert.ok(header.includes('href="/docs/whatsnew"'), "desktop whatsnew link");
  assert.ok(!header.includes('href="/docs"'), "no desktop docs link");
  assert.ok(header.includes('id="mobile-site-nav"'));
  assert.ok(header.includes("aria-expanded={mobileOpen}"));
  assert.ok(header.includes("aria-controls={mobileOpen ? 'mobile-site-nav' : undefined}"));
  assert.ok(header.includes("event.key === 'Escape'"));
});

test("docs shell provides mobile drawer and on-this-page table of contents", () => {
  const shell = read("components/docs/DocsShell.tsx");
  assert.ok(shell.includes("aria-label=\"Open docs navigation\""));
  assert.ok(shell.includes("aria-modal=\"true\""));
  assert.ok(shell.includes("document.body.style.overflow = 'hidden'"));

  const article = read("components/docs/DocsArticle.tsx");
  assert.ok(article.includes("docs-mobile-toc"));
  assert.ok(article.includes("<TableOfContents items={toc} />"));

  const toc = read("components/docs/TableOfContents.tsx");
  assert.ok(toc.includes("IntersectionObserver"));
  assert.ok(toc.includes('aria-label="On this page"'));

  const css = read("app/docs/docs.css");
  assert.match(css, /@media \(max-width: 1279px\)[\s\S]*?\.docs-toc\s*\{\s*display:\s*none;/);
});

test("whatsnew story uses GSAP with a reduced-motion escape hatch", () => {
  const story = read("components/docs/WhatsNewStory.tsx");
  assert.ok(story.includes("from '@/lib/gsap'"));
  assert.ok(story.includes("prefersReducedMotion()"));
  assert.ok(story.includes("scrollTrigger"));
  assert.ok(story.includes("ctx.revert()"));

  const css = read("app/docs/docs.css");
  assert.ok(css.includes("@media (prefers-reduced-motion: reduce)"));
  assert.ok(css.includes("--docs-bg: #000000"));
  assert.ok(css.includes(".docs-root {"));
});
