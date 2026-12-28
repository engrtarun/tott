import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import LatestMoviesGrid from "@/components/LatestMoviesGrid";
import { loadArchiveMovies } from "@/lib/archive-movies";
import { slicePage, totalPagesFor } from "@/lib/pagination";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = {
  params: Promise<{ n: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { n } = await params;
  return {
    title: `Page ${n}: Latest Releases - TOTT`,
    description: "Latest Releases on TOTT — continued pages of the full movie archive.",
  };
}

/**
 * Continuation of the homepage's Latest Releases strip: /page/2 starts where
 * the homepage grid stops (24 movies per page). Page 1 lives on the homepage,
 * anything outside the catalog is a 404.
 */
export default async function ArchivePage({ params }: Props) {
  const { n } = await params;
  if (!/^\d+$/.test(n)) notFound();

  const page = Number.parseInt(n, 10);
  if (page <= 1) redirect("/");

  const archive = await loadArchiveMovies();
  const totalPages = totalPagesFor(archive.length);
  if (page > totalPages) notFound();

  return (
    <main className="min-h-screen pb-20 bg-[var(--background)]">
      <Header />

      <div className="mt-10 mb-16">
        <LatestMoviesGrid
          movies={slicePage(archive, page)}
          currentPage={page}
          totalPages={totalPages}
          showHeading={false}
        />
      </div>

      <Footer />
    </main>
  );
}
