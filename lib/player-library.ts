// Local favourites + "My Playlist" for the custom player, kept in localStorage.
// YouTube streams can't be renamed/deleted, but bookmarking and playlists still
// make sense on the web.

export type LibraryMode = 'movie' | 'trailer' | 'saved';

export interface LibraryItem {
  videoId: string;
  title: string;
  mode: LibraryMode;
  watchId?: string;
  poster?: string;
  tags?: string[];
  addedAt: number;
}

export interface PlayerLibrary {
  favorites: LibraryItem[];
  playlist: LibraryItem[];
}

export const PLAYER_LIBRARY_KEY = 'tott-player-library-v1';

export const EMPTY_PLAYER_LIBRARY: PlayerLibrary = { favorites: [], playlist: [] };

function isLibraryItem(value: unknown): value is LibraryItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<LibraryItem>;
  return (
    typeof item.videoId === 'string' &&
    item.videoId.length > 0 &&
    typeof item.title === 'string' &&
    typeof item.addedAt === 'number'
  );
}

function sanitizeList(value: unknown): LibraryItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: LibraryItem[] = [];
  for (const entry of value) {
    if (!isLibraryItem(entry) || seen.has(entry.videoId)) continue;
    seen.add(entry.videoId);
    out.push({
      videoId: entry.videoId,
      title: entry.title,
      mode: entry.mode === 'trailer' ? 'trailer' : entry.mode === 'movie' ? 'movie' : 'saved',
      watchId: typeof entry.watchId === 'string' ? entry.watchId : undefined,
      poster: typeof entry.poster === 'string' ? entry.poster : undefined,
      tags: Array.isArray(entry.tags) ? entry.tags.filter((t): t is string => typeof t === 'string') : [],
      addedAt: entry.addedAt,
    });
  }
  return out;
}

export function loadPlayerLibrary(): PlayerLibrary {
  if (typeof window === 'undefined') return EMPTY_PLAYER_LIBRARY;
  try {
    const raw = window.localStorage.getItem(PLAYER_LIBRARY_KEY);
    if (!raw) return EMPTY_PLAYER_LIBRARY;
    const parsed = JSON.parse(raw) as Partial<PlayerLibrary>;
    return {
      favorites: sanitizeList(parsed.favorites),
      playlist: sanitizeList(parsed.playlist),
    };
  } catch {
    return EMPTY_PLAYER_LIBRARY;
  }
}

export function savePlayerLibrary(library: PlayerLibrary): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PLAYER_LIBRARY_KEY, JSON.stringify(library));
  } catch {
    // Ignore storage failures.
  }
}

export function isFavorite(library: PlayerLibrary, videoId: string): boolean {
  return library.favorites.some((item) => item.videoId === videoId);
}

export function isInPlaylist(library: PlayerLibrary, videoId: string): boolean {
  return library.playlist.some((item) => item.videoId === videoId);
}

export function toggleFavoriteItem(library: PlayerLibrary, item: LibraryItem): {
  library: PlayerLibrary;
  added: boolean;
} {
  const exists = isFavorite(library, item.videoId);
  const favorites = exists
    ? library.favorites.filter((entry) => entry.videoId !== item.videoId)
    : [item, ...library.favorites];
  return { library: { ...library, favorites }, added: !exists };
}

export function addPlaylistItem(library: PlayerLibrary, item: LibraryItem): {
  library: PlayerLibrary;
  added: boolean;
} {
  if (isInPlaylist(library, item.videoId)) return { library, added: false };
  return {
    library: { ...library, playlist: [item, ...library.playlist] },
    added: true,
  };
}

export function removePlaylistItem(library: PlayerLibrary, videoId: string): PlayerLibrary {
  return { ...library, playlist: library.playlist.filter((entry) => entry.videoId !== videoId) };
}

export function removeFavoriteItem(library: PlayerLibrary, videoId: string): PlayerLibrary {
  return { ...library, favorites: library.favorites.filter((entry) => entry.videoId !== videoId) };
}
