import { Flame } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { catalogPosterFallback } from "@/lib/video-id";
import Pagination from "@/components/Pagination";

type Movie = {
  id: string;
  title: string;
  year?: string | number;
  poster?: string;
  tags?: string[];
  quality?: string;
  genre?: string;
  director?: string;
  stars?: string;
};

type LatestMoviesGridProps = {
  /** The slice of the archive this page shows (homepage = page 1). */
  movies: Movie[];
  /** 1-based; page 1 renders the homepage strip. */
  currentPage?: number;
  totalPages: number;
  /** Hidden in search mode and when the catalog fits on one page. */
  showPagination?: boolean;
  /**
   * The strip heading. Continuation pages (/page/N) hide it — the browser
   * title already says which page this is.
   */
  showHeading?: boolean;
};

/**
 * "Latest Releases on TOTT" strip: a pure render of the archive slice it is
 * given, plus the pagination row that continues into /page/N.
 */
export default function LatestMoviesGrid({
  movies,
  currentPage = 1,
  totalPages,
  showPagination = true,
  showHeading = true,
}: LatestMoviesGridProps) {
  return (
    <section className="px-4 md:px-8 max-w-[1400px] mx-auto">
      {showHeading && (
        <h3 className="text-[22px] font-extrabold text-[var(--foreground)] mb-6 border-l-[3px] border-[#ff9800] pl-3 flex items-center gap-2">
          <Flame className="w-6 h-6 text-[#ff9800] fill-[#ff9800]" /> Latest Releases on TOTT
        </h3>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-8" data-reveal-stagger>
        {movies.map((movie) => (
          <Link key={movie.id} href={`/movie/${movie.id}`} className="group relative bg-transparent flex flex-col gap-2 cursor-pointer transition-transform duration-300 hover:-translate-y-1">
            <div className="relative aspect-[2/3] w-full rounded shadow-sm overflow-hidden border border-[var(--border-color)]">
              <Image
                src={movie.poster || catalogPosterFallback(movie.id)}
                alt={movie.title}
                fill
                className={`object-cover ${!movie.poster && "object-center"} transition-opacity duration-300 group-hover:opacity-80`}
                sizes="(max-width: 768px) 50vw, 25vw"
                unoptimized
              />

              <div className="absolute top-1.5 right-1.5 flex gap-[3px] flex-wrap justify-end max-w-[85%] z-10">
                {movie.tags?.includes("Upcoming") ? (
                  <span className="inline-flex items-center justify-center px-[5px] py-[2px] rounded-[2px] font-[system-ui] text-[9px] font-bold uppercase bg-gradient-to-br from-red-700 to-red-600 text-white border border-red-500/40 shadow-[0_1px_3px_rgba(185,28,28,0.4)] backdrop-blur-sm">Upcoming</span>
                ) : (
                  <>
                    <span className="inline-flex items-center justify-center px-[5px] py-[2px] rounded-[2px] font-[system-ui] text-[9px] font-bold uppercase bg-gradient-to-br from-[#d97706] to-[#f59e0b] text-black border border-amber-400/50 shadow-[0_1px_3px_rgba(217,119,6,0.5)] backdrop-blur-sm">{movie.quality || "HD"}</span>
                    {movie.quality === "4K" && <span className="inline-flex items-center justify-center px-[4px] py-[2px] rounded-[2px] font-[system-ui] text-[9px] font-bold uppercase bg-black text-white border border-white/30 backdrop-blur-sm">DV</span>}
                    <span className="inline-flex items-center justify-center px-[5px] py-[2px] rounded-[2px] font-[system-ui] text-[9px] font-bold uppercase bg-gradient-to-br from-red-700 to-red-600 text-white border border-red-500/40 shadow-[0_1px_3px_rgba(185,28,28,0.4)] backdrop-blur-sm">HDR</span>
                  </>
                )}
              </div>

              <div className="absolute inset-0 bg-black/80 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-center justify-center p-4">
                <div className="flex flex-wrap gap-1.5 justify-center">
                  {movie.genre?.split(",").map((genre) => (
                    <span key={genre} className="px-2 py-1 bg-white/10 rounded-sm text-xs font-semibold text-white/90 uppercase">{genre.trim()}</span>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-1 flex flex-col gap-0.5 mt-1">
              <h4 className="text-[var(--foreground)] font-bold text-sm line-clamp-1 group-hover:text-[#ff9800] transition-colors">{movie.title}</h4>
              <div className="flex flex-wrap items-center gap-1 text-[var(--text-muted)] text-[11px] font-medium">
                <span>{movie.year}</span>
              </div>
            </div>
          </Link>
        ))}
      </div>

      {showPagination && <Pagination currentPage={currentPage} totalPages={totalPages} />}
    </section>
  );
}
