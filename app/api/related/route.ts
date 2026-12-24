import { NextResponse } from 'next/server';
import { loadArchiveMovies } from '@/lib/archive-movies';
import { getRelatedMovies, type RecMovie } from '@/lib/recommendations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * "More like this" candidates for a movie id. Used by the in-player rail when
 * the viewer switches to a related title without leaving the player, so the
 * rail re-ranks around whatever is playing now.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = (url.searchParams.get('id') || '').trim();
  if (!id) {
    return NextResponse.json({ error: 'id is required' }, { status: 400 });
  }
  const requestedLimit = Number(url.searchParams.get('limit') ?? 12);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(3, Math.min(Math.round(requestedLimit), 20))
    : 12;

  try {
    const archive = await loadArchiveMovies();
    const catalog: RecMovie[] = archive
      .filter((movie) => Boolean(movie.id && movie.title && movie.youtubeId))
      .map((movie) => ({
        id: movie.id,
        title: movie.title,
        year: movie.year,
        poster: movie.poster,
        tags: movie.tags ?? [],
        genre: movie.genre,
        youtubeId: movie.youtubeId,
        director: movie.director,
        stars: movie.stars,
        quality: movie.quality,
      }));
    const related = getRelatedMovies(catalog, id, { limit }).filter(
      (movie) => Boolean(movie.youtubeId) && movie.id !== id,
    );
    return NextResponse.json(
      { related },
      { headers: { 'Cache-Control': 'public, max-age=300, stale-while-revalidate=600' } },
    );
  } catch (error) {
    console.error('Related movies lookup failed:', error);
    return NextResponse.json({ related: [] });
  }
}
