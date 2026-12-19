// Web verification for planner candidates.
//
// Groq proposes a title + year; this module checks it against a real film
// record before any YouTube search or poster generation is spent on it.
// Primary source: Wikipedia (English first, then Hindi). Optional fallback:
// OMDb when its key is configured. Pure parsing lives in lib/upcoming-quality.ts
// so tests can exercise it without network access.

import {
  parseOmdbFacts,
  rankWikipediaFilmPages,
  type QualityFacts,
} from "./upcoming-quality";

const USER_AGENT =
  "TOTTPlanner/1.0 (https://tottorignal.pages.dev; movie-verification)";

export type FactsLookupResult =
  | { status: "ok"; facts: QualityFacts }
  | { status: "not_found"; detail: string }
  | { status: "error"; detail: string };

type WikiPage = {
  title?: string;
  extract?: string;
  thumbnail?: { source?: string };
  original?: { source?: string };
  revisions?: Array<{ slots?: { main?: { "*"?: string } } }>;
};

type WikiPageRecord = {
  title: string;
  extract: string;
  wikitext: string;
  url: string;
  posterUrl?: string;
};

type WikiQueryResult = {
  pages: WikiPageRecord[];
  status: number;
  failed?: boolean;
  detail?: string;
};

async function queryWikipedia(
  lang: "en" | "hi",
  title: string,
  year: string,
  timeoutMs: number,
  mode: "search" | "title" = "search",
): Promise<WikiQueryResult> {
  const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  url.searchParams.set("action", "query");
  url.searchParams.set("format", "json");
  if (mode === "title") {
    // Exact-title fallback with redirects: generator=search misses valid film
    // pages when the query words rank actors/songs above the film.
    url.searchParams.set("titles", title);
  } else {
    url.searchParams.set("generator", "search");
    url.searchParams.set(
      "gsrsearch",
      `${title}${year ? ` ${year}` : ""} film`.trim(),
    );
    url.searchParams.set("gsrlimit", "4");
  }
  // pageimages rides on the same request (zero extra subrequests): the film's
  // Wikipedia poster becomes a high-quality poster source for the planner.
  url.searchParams.set("prop", "extracts|revisions|pageimages");
  url.searchParams.set("exintro", "1");
  url.searchParams.set("explaintext", "1");
  url.searchParams.set("rvprop", "content");
  url.searchParams.set("rvslots", "main");
  url.searchParams.set("redirects", "1");
  url.searchParams.set("piprop", "thumbnail|original");
  url.searchParams.set("pithumbsize", "800");
  url.searchParams.set("pilicense", "any");
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
        "Accept-Language": lang === "hi" ? "hi,en;q=0.8" : "en",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { pages: [], status: response.status, failed: response.status >= 500 || response.status === 429 };
    }
    const body = (await response.json()) as {
      query?: { pages?: Record<string, WikiPage> | WikiPage[] };
    };
    const rawPages = body.query?.pages;
    const pages = Array.isArray(rawPages)
      ? rawPages
      : Object.values(rawPages ?? {});
    return {
      status: response.status,
      pages: pages
        .map((page) => {
          const pageTitle = typeof page.title === "string" ? page.title : "";
          const extract = typeof page.extract === "string" ? page.extract : "";
          const wikitext = page.revisions?.[0]?.slots?.main?.["*"] ?? "";
          if (!pageTitle) return null;
          const posterUrl =
            page.thumbnail?.source ?? page.original?.source ?? undefined;
          return {
            title: pageTitle,
            extract,
            wikitext,
            url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(pageTitle.replace(/\s+/g, "_"))}`,
            ...(posterUrl ? { posterUrl } : {}),
          };
        })
        .filter((page): page is WikiPageRecord => Boolean(page)),
    };
  } catch (error) {
    return { pages: [], status: 0, failed: true, detail: (error as Error).message };
  }
}

async function lookupOmdb(title: string, year: string, timeoutMs: number): Promise<QualityFacts | null> {
  const apiKey = (process.env.OMDB_API_KEY || "").trim();
  if (!apiKey) return null;
  try {
    const url = new URL("https://www.omdbapi.com/");
    url.searchParams.set("t", title);
    if (year) url.searchParams.set("y", year);
    url.searchParams.set("type", "movie");
    url.searchParams.set("plot", "full");
    url.searchParams.set("apikey", apiKey);
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Record<string, unknown>;
    if (body.Response === "False") return null;
    return parseOmdbFacts({
      title: typeof body.Title === "string" ? body.Title : title,
      year: typeof body.Year === "string" ? body.Year : year,
      runtime: typeof body.Runtime === "string" ? body.Runtime : undefined,
      director: typeof body.Director === "string" ? body.Director : undefined,
      actors: typeof body.Actors === "string" ? body.Actors : undefined,
      plot: typeof body.Plot === "string" ? body.Plot : undefined,
      language: typeof body.Language === "string" ? body.Language : undefined,
      genre: typeof body.Genre === "string" ? body.Genre : undefined,
      poster: typeof body.Poster === "string" ? body.Poster : undefined,
    });
  } catch {
    return null;
  }
}

/**
 * Look up a film on Wikipedia (and OMDb when available).
 * `not_found` means the web sources responded but did not confirm a film with
 * this title/year; `error` means the lookup itself could not complete.
 */
export async function lookupMovieFacts(
  title: string,
  year: string,
  options: { timeoutMs?: number } = {},
): Promise<FactsLookupResult> {
  const cleanTitle = String(title ?? "").trim();
  const cleanYear = String(year ?? "").trim();
  if (cleanTitle.length < 2) return { status: "not_found", detail: "empty title" };
  const timeoutMs = Math.max(2000, Math.min(15000, options.timeoutMs ?? 8000));
  let networkError: string | null = null;
  const exactTitle = cleanTitle.replace(/\s*\((?:19|20)\d{2}\)\s*$/, "").trim();

  for (const lang of ["en", "hi"] as const) {
    const searchYear = lang === "hi" ? "" : cleanYear;
    const response = await queryWikipedia(lang, cleanTitle, searchYear, timeoutMs, "search");
    if (response.failed) {
      networkError = networkError ?? `Wikipedia ${lang} request failed (status ${response.status})`;
      continue;
    }
    const ranked = rankWikipediaFilmPages(
      { title: cleanTitle, year: cleanYear },
      response.pages,
      `wikipedia-${lang}`,
    );
    if (ranked && ranked.score >= 60) {
      return { status: "ok", facts: ranked.facts };
    }
    // Search can rank actors/songs above the film page (or drop the film from
    // the top results). Direct titles= lookup resolves the exact film page.
    if (exactTitle) {
      const direct = await queryWikipedia(lang, exactTitle, "", timeoutMs, "title");
      if (!direct.failed) {
        const directRanked = rankWikipediaFilmPages(
          { title: cleanTitle, year: cleanYear },
          direct.pages,
          `wikipedia-${lang}`,
        );
        if (directRanked && directRanked.score >= 60) {
          return { status: "ok", facts: directRanked.facts };
        }
      }
    }
  }

  const omdb = await lookupOmdb(cleanTitle, cleanYear, timeoutMs);
  if (omdb) return { status: "ok", facts: omdb };

  if (networkError) return { status: "error", detail: networkError };
  return {
    status: "not_found",
    detail: `no film page matched "${cleanTitle}"${cleanYear ? ` (${cleanYear})` : ""} on Wikipedia`,
  };
}
