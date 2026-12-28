import type { Metadata } from 'next';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import DocsShell from '@/components/docs/DocsShell';
import './docs.css';

export const metadata: Metadata = {
  title: {
    default: 'Documentation',
    template: '%s · TOTT Docs',
  },
  description:
    'How TOTT works: playback, live news, search, device install, admin tools and architecture.',
};

export default function DocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="docs-root flex min-h-screen flex-col">
      <Header />
      <DocsShell>{children}</DocsShell>
      <Footer />
    </div>
  );
}
