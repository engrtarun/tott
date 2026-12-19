import Image from "next/image";
import Link from "next/link";
import { catalogPosterFallback } from "@/lib/video-id";

type SectionMovie = {
  id: string;
  title: string;
  year?: string | number;
  poster?: string;
  tags?: string[];
  quality?: string;
  genre?: string;
};

type SectionRailProps = {
  /** Anchor id — Header links point at /#korean and /#hollywood. */
  id: string;
  label: string;
  movies: SectionMovie[];
  /** Poster frame aspect: 2:3 for regular catalog art, 9:16 for vertical posters. */
  posterAspect?: "2/3" | "9/16";
};

/**
 * One tag-backed homepage rail (Popular Korean Movies, Popcorn Ready?
 * Hollywood, ...). Rendered from the section registry in lib/home-sections.ts
 * so any registered list gets this markup without a new component.
 */
export default function SectionRail({ id, label, movies, posterAspect = "2/3" }: SectionRailProps) {
  const frameClass = posterAspect === "9/16" ? "aspect-[9/16]" : "aspect-[2/3]";
  return (
    <section id={id} className="px-4 md:px-8 max-w-[1400px] mx-auto scroll-mt-20" data-reveal>
      <h3 className="text-[22px] font-extrabold text-[var(--foreground)] mb-6 border-l-[3px] border-[#ff9800] pl-3">
        {label}
      </h3>

      <div
        className="flex gap-4 md:gap-5 overflow-x-auto snap-x snap-mandatory hide-scrollbar pb-6 pt-2"
        data-reveal-stagger
      >
        {movies.map((movie) => (
          <Link
            key={movie.id}
            href={`/movie/${movie.id}`}
            className="flex-none w-[150px] md:w-[180px] lg:w-[200px] group relative bg-transparent flex flex-col gap-2 cursor-pointer transition-transform duration-300 hover:-translate-y-1 snap-start"
          >
            <div className={`relative ${frameClass} w-full rounded shadow-sm overflow-hidden border border-[var(--border-color)]`}>
              <Image
                src={movie.poster || catalogPosterFallback(movie.id)}
                alt={movie.title}
                fill
                className="object-cover transition-opacity duration-300 group-hover:opacity-80"
                sizes="(max-width: 768px) 50vw, 25vw"
                unoptimized
              />

              <div className="absolute top-1.5 right-1.5 flex gap-[3px] flex-wrap justify-end max-w-[85%] z-10">
                <span className="inline-flex items-center justify-center px-[5px] py-[2px] rounded-[2px] font-[system-ui] text-[9px] font-bold tracking-[0.3px] uppercase bg-gradient-to-br from-[#d97706] to-[#f59e0b] text-black border border-amber-400/50 shadow-[0_1px_3px_rgba(217,119,6,0.5)] backdrop-blur-sm">
                  {movie.quality || "HD"}
                </span>
                <span className="inline-flex items-center justify-center px-[5px] py-[2px] rounded-[2px] font-[system-ui] text-[9px] font-bold tracking-[0.3px] uppercase bg-gradient-to-br from-[#1d4ed8] to-[#2563eb] text-white border border-blue-400/40 shadow-[0_1px_3px_rgba(29,78,216,0.5)] backdrop-blur-sm">
                  {movie.tags?.includes("Haryanvi") ? "Haryanvi" : "Hindi"}
                </span>
              </div>

              {/* Hover Overlay with Genres */}
              <div className="absolute inset-0 bg-black/80 opacity-0 group-hover:opacity-100 transition-opacity duration-300 flex items-center justify-center p-4">
                <div className="flex flex-wrap gap-1.5 justify-center">
                  {movie.genre?.split(",").map((g, i) => (
                    <span
                      key={i}
                      className="px-2 py-1 bg-white/10 rounded-sm text-xs font-semibold text-white/90 uppercase tracking-wider"
                    >
                      {g.trim()}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-1 flex flex-col gap-0.5 mt-1">
              <h4 className="text-[var(--foreground)] font-bold text-sm line-clamp-1 group-hover:text-[#ff9800] transition-colors">
                {movie.title}
              </h4>
              <div className="flex flex-wrap items-center gap-1 text-[var(--text-muted)] text-[11px] font-medium">
                <span>{movie.year}</span>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
