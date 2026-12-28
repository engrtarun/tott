import type { Metadata } from 'next';
import DocsArticle from '@/components/docs/DocsArticle';
import DocsPager from '@/components/docs/DocsPager';
import WhatsNewStory from '@/components/docs/WhatsNewStory';
import { WHATS_NEW_ACTS, WHATS_NEW_NEXT, WHATS_NEW_TOC } from '@/lib/docs';

export const metadata: Metadata = {
  title: "What's New",
  description:
    'The TOTT release story in four acts: the Arc-style live player, 200 news channels, the home page registry and the control room.',
};

export default function WhatsNewPage() {
  const sceneCount = WHATS_NEW_ACTS.reduce(
    (total, act) => total + act.beats.length,
    0,
  );

  return (
    <DocsArticle toc={WHATS_NEW_TOC}>
      <WhatsNewStory
        acts={WHATS_NEW_ACTS}
        nextItems={WHATS_NEW_NEXT}
        stats={{ scenes: sceneCount, acts: WHATS_NEW_ACTS.length }}
      />
      <DocsPager prev={{ href: '/docs', title: 'Documentation' }} />
    </DocsArticle>
  );
}
