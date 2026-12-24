/**
 * Catalog ids are either a bare YouTube id (`5DIVobt06Eg`) or, historically, a
 * YouTube id with a suffix (`ePO5M5DE01I_1` marks a re-listed duplicate).
 *
 * Splitting on every `_` was wrong: plenty of real YouTube ids contain an
 * underscore of their own (`e_z2zH5mS5k`, `_wZj-hP1I-8`, `e-3dmgNJm_8`), and
 * splitting those produced a 9-character string. The player validates the id
 * with /^[\w-]{11}$/, so those titles silently refused to play at all.
 */
export function videoIdFromCatalogId(id: string): string {
  const withoutSuffix = id.replace(/_\d+$/, "");
  if (/^[\w-]{11}$/.test(withoutSuffix)) return withoutSuffix;
  if (/^[\w-]{11}$/.test(id)) return id;
  return withoutSuffix.split("_")[0];
}

/** Poster/thumbnail fallback for a catalog entry. */
export function catalogPosterFallback(id: string, size: "maxresdefault" | "hqdefault" = "maxresdefault"): string {
  return `https://img.youtube.com/vi/${videoIdFromCatalogId(id)}/${size}.jpg`;
}

/** Extract a YouTube video id from a watch/short/embed URL (or a bare id). */
export function youtubeIdFromUrl(value?: string): string {
  if (!value) return "";
  const match = value.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/);
  if (match) return match[1];
  return /^[\w-]{11}$/.test(value) ? value : "";
}
