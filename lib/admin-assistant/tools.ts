// Read-only tools for the AdminAssistant.
//
// Phase 1 tools only observe: code snapshot, MongoDB, settings, health and
// activity. Every tool validates its own arguments, caps its output, and
// returns plain JSON the orchestrator can hand to the model as an untrusted
// observation. Nothing here can mutate the site.

import type { Db } from "mongodb";
import { ObjectId } from "mongodb";
import catalogJson from "@/data/youtube-movies.json";
import { getMongoClient } from "@/lib/mongodb";
import { getSettingsView } from "@/lib/settings-store";
import { getHealthView } from "@/lib/movie-health";
import { getRuns } from "@/lib/hero-store";
import { CODE_SNAPSHOT } from "./code-snapshot.generated";
import { getProjectMapSection, PROJECT_MAP_SECTION_KEYS } from "./knowledge";

export type ToolSpec = {
  name: string;
  className: "read";
  description: string;
  args: string;
  parameters: Record<string, unknown>;
};

export type ToolOutcome = {
  summary: string;
  data: unknown;
};

function schema(properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> {
  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: "project_map",
    className: "read",
    description: "Curated map of the repo: stack, routes, core modules, data, commands, env names, where to change what.",
    args: `{ "section"?: ${PROJECT_MAP_SECTION_KEYS.map((key) => `"${key}"`).join(" | ")} | "all" }`,
    parameters: schema({
      section: { type: "string", description: `One of: all, ${PROJECT_MAP_SECTION_KEYS.join(", ")}` },
    }),
  },
  {
    name: "list_files",
    className: "read",
    description: "List files in the generated source snapshot (path, lines, bytes).",
    args: `{ "prefix"?: string, "limit"?: number }`,
    parameters: schema({
      prefix: { type: "string", description: "Optional repo-relative folder prefix, e.g. lib/admin-assistant" },
      limit: { type: "number", minimum: 1, maximum: 500 },
    }),
  },
  {
    name: "read_file",
    className: "read",
    description: "Read a source file (or a line range) from the snapshot. Max 400 lines / 16k chars per call.",
    args: `{ "path": string, "startLine"?: number, "endLine"?: number }`,
    parameters: schema(
      {
        path: { type: "string", description: "Repo-relative path, e.g. lib/dead-link.ts" },
        startLine: { type: "number", minimum: 1 },
        endLine: { type: "number", minimum: 1 },
      },
      ["path"],
    ),
  },
  {
    name: "search_code",
    className: "read",
    description: "Plain-text search across snapshot files. Returns path, line number and preview.",
    args: `{ "query": string, "pathPrefix"?: string, "maxResults"?: number }`,
    parameters: schema(
      {
        query: { type: "string" },
        pathPrefix: { type: "string" },
        maxResults: { type: "number", minimum: 1, maximum: 40 },
      },
      ["query"],
    ),
  },
  {
    name: "db_overview",
    className: "read",
    description: "MongoDB availability plus document counts for the known collections.",
    args: `{}`,
    parameters: schema({}),
  },
  {
    name: "list_movies",
    className: "read",
    description: "List catalogue movies from MongoDB (fallback: static data/youtube-movies.json) with filters.",
    args: `{ "query"?: string, "year"?: string | number, "tag"?: string, "quality"?: string, "limit"?: number, "source"?: "auto" | "db" | "catalog" }`,
    parameters: schema({
      query: { type: "string", description: "Case-insensitive title substring" },
      year: { oneOf: [{ type: "string" }, { type: "number" }] },
      tag: { type: "string" },
      quality: { type: "string" },
      limit: { type: "number", minimum: 1, maximum: 50 },
      source: { type: "string", enum: ["auto", "db", "catalog"] },
    }),
  },
  {
    name: "get_movie",
    className: "read",
    description: "Fetch one movie by MongoDB _id or static catalogue YouTube id.",
    args: `{ "id": string }`,
    parameters: schema({ id: { type: "string" } }, ["id"]),
  },
  {
    name: "get_catalog_stats",
    className: "read",
    description: "Catalogue size, year distribution, top tags and quality badges.",
    args: `{}`,
    parameters: schema({}),
  },
  {
    name: "get_settings",
    className: "read",
    description: "Sanitized admin settings: active provider, provider configured flags/models, section order, prompt overrides. Never keys.",
    args: `{}`,
    parameters: schema({}),
  },
  {
    name: "get_health",
    className: "read",
    description: "Dead-link health counts and entries (filter by status/decision).",
    args: `{ "status"?: "ok" | "dead" | "unverified", "decision"?: "pending" | "keep" | "hide", "limit"?: number }`,
    parameters: schema({
      status: { type: "string", enum: ["ok", "dead", "unverified"] },
      decision: { type: "string", enum: ["pending", "keep", "hide"] },
      limit: { type: "number", minimum: 1, maximum: 50 },
    }),
  },
  {
    name: "get_activity",
    className: "read",
    description: "Recent trailer-automation / health runs with status and summary counts.",
    args: `{ "limit"?: number }`,
    parameters: schema({ limit: { type: "number", minimum: 1, maximum: 20 } }),
  },
];

export const TOOL_NAMES = TOOL_SPECS.map((spec) => spec.name);

export function toolManifest(): string {
  return TOOL_SPECS.map((spec) => `- ${spec.name}${spec.args}\n  ${spec.description}`).join("\n");
}

/** OpenAI-compatible function definitions for native tool calling. */
export function toolDefinitions(): Array<{
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}> {
  return TOOL_SPECS.map((spec) => ({
    type: "function" as const,
    function: {
      name: spec.name,
      description: `${spec.description} Arguments: ${spec.args}`,
      parameters: spec.parameters,
    },
  }));
}

type CatalogItem = {
  id: string;
  title: string;
  year?: number | string;
  tags?: string[];
  poster?: string;
  genre?: string;
  quality?: string;
  runtime?: string;
  studio?: string;
  description?: string;
  director?: string;
  stars?: string;
  tagline?: string;
};

const CATALOG = catalogJson as CatalogItem[];

const DB_NAME = "tott_movies";
const KNOWN_COLLECTIONS = [
  "movies",
  "app_settings",
  "movie_health",
  "hero_trailers",
  "hero_runs",
  "hero_locks",
];

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}\n…[truncated ${value.length - max} chars]` : value;
}

function argString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function argNumber(args: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const value = args[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

/** Reject traversal and absolute paths; the snapshot only knows repo-relative paths. */
function normalizeRepoPath(raw: string): string | null {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\.?\//, "").trim();
  if (!cleaned || cleaned.includes("\0")) return null;
  if (cleaned.startsWith("/") || /^[a-zA-Z]:/.test(cleaned)) return null;
  const parts = cleaned.split("/");
  if (parts.some((part) => part === "..")) return null;
  return parts.filter((part) => part && part !== ".").join("/");
}

function findSnapshotFile(path: string) {
  const normalized = normalizeRepoPath(path);
  if (!normalized) return null;
  const exact = CODE_SNAPSHOT.files.find((file) => file.path === normalized);
  if (exact) return exact;
  const suffix = CODE_SNAPSHOT.files.filter((file) => file.path.endsWith(`/${normalized}`));
  if (suffix.length === 1) return suffix[0];
  const base = normalized.split("/").pop();
  if (base) {
    const byName = CODE_SNAPSHOT.files.filter((file) => file.path.split("/").pop() === base);
    if (byName.length === 1) return byName[0];
  }
  return null;
}

async function getDb(): Promise<Db | null> {
  if (!process.env.MONGODB_URI) return null;
  try {
    const client = await getMongoClient();
    return client.db(DB_NAME);
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function movieMatches(
  movie: Record<string, unknown>,
  filters: { query?: string; year?: string; tag?: string; quality?: string },
): boolean {
  const title = typeof movie.title === "string" ? movie.title : "";
  if (filters.query && !title.toLowerCase().includes(filters.query.toLowerCase())) return false;
  if (filters.year && String(movie.year ?? "") !== filters.year) return false;
  const tags = stringList(movie.tags).map((tag) => tag.toLowerCase());
  if (filters.tag && !tags.includes(filters.tag.toLowerCase())) return false;
  if (filters.quality) {
    const badges = [...stringList(movie.qualityBadges), ...stringList(movie.tags)].map((badge) =>
      badge.toLowerCase(),
    );
    if (!badges.includes(filters.quality.toLowerCase())) return false;
  }
  return true;
}

type MovieRow = {
  id: string;
  title: string;
  year?: number | string;
  tags?: string[];
  qualityBadges?: string[];
  thumbnailUrl?: string;
  trailerUrl?: string;
  watchUrl?: string;
  source: "db" | "catalog";
};

function compactMovie(movie: Record<string, unknown>, source: "db" | "catalog"): MovieRow {
  return {
    id: String(movie._id ?? movie.id ?? ""),
    title: typeof movie.title === "string" ? movie.title : "(untitled)",
    year: typeof movie.year === "number" || typeof movie.year === "string" ? movie.year : undefined,
    tags: Array.isArray(movie.tags) ? (movie.tags as string[]).slice(0, 12) : undefined,
    qualityBadges: Array.isArray(movie.qualityBadges)
      ? (movie.qualityBadges as string[]).slice(0, 8)
      : undefined,
    thumbnailUrl: typeof movie.thumbnailUrl === "string" ? movie.thumbnailUrl : undefined,
    trailerUrl: typeof movie.trailerUrl === "string" ? movie.trailerUrl : undefined,
    watchUrl: typeof movie.watchUrl === "string" ? movie.watchUrl : undefined,
    source,
  };
}

async function projectMap(args: Record<string, unknown>): Promise<ToolOutcome> {
  const section = argString(args, "section");
  const text = getProjectMapSection(section);
  return {
    summary: section ? `project map · ${section}` : "project map · all sections",
    data: { section: section ?? "all", text },
  };
}

async function listFiles(args: Record<string, unknown>): Promise<ToolOutcome> {
  const prefix = normalizeRepoPath(argString(args, "prefix") ?? "");
  const limit = argNumber(args, "limit", 200, 1, 500);
  const files = CODE_SNAPSHOT.files
    .filter((file) => !prefix || file.path === prefix || file.path.startsWith(`${prefix}/`))
    .slice(0, limit)
    .map((file) => ({ path: file.path, lines: file.lines, bytes: file.bytes }));
  return {
    summary: `list_files · ${files.length} file(s)${prefix ? ` under ${prefix}` : ""}`,
    data: { prefix: prefix ?? null, total: CODE_SNAPSHOT.fileCount, returned: files.length, files },
  };
}

async function readFile(args: Record<string, unknown>): Promise<ToolOutcome> {
  const rawPath = argString(args, "path");
  if (!rawPath) throw new Error("read_file needs a path");
  const file = findSnapshotFile(rawPath);
  if (!file) throw new Error(`File not found in snapshot: ${rawPath}`);

  const lines = file.content.split("\n");
  const start = argNumber(args, "startLine", 1, 1, Math.max(1, lines.length));
  const requestedEnd = argNumber(args, "endLine", lines.length, start, Math.max(start, lines.length));
  const end = Math.min(requestedEnd, start + 399, lines.length);
  const slice = lines.slice(start - 1, end).join("\n");
  const content = clip(slice, 16000);

  return {
    summary: `read_file · ${file.path} · lines ${start}-${end}/${lines.length}`,
    data: {
      path: file.path,
      lines: file.lines,
      startLine: start,
      endLine: end,
      truncated: end < lines.length || content.length < slice.length,
      content,
    },
  };
}

async function searchCode(args: Record<string, unknown>): Promise<ToolOutcome> {
  const query = argString(args, "query");
  if (!query) throw new Error("search_code needs a query");
  const prefix = normalizeRepoPath(argString(args, "pathPrefix") ?? "");
  const maxResults = argNumber(args, "maxResults", 15, 1, 40);
  const needle = query.toLowerCase();
  const matches: Array<{ path: string; line: number; preview: string }> = [];
  let filesSearched = 0;

  for (const file of CODE_SNAPSHOT.files) {
    if (prefix && !(file.path === prefix || file.path.startsWith(`${prefix}/`))) continue;
    filesSearched += 1;
    const lines = file.content.split("\n");
    for (let index = 0; index < lines.length; index += 1) {
      if (!lines[index].toLowerCase().includes(needle)) continue;
      matches.push({
        path: file.path,
        line: index + 1,
        preview: clip(lines[index].trim(), 240),
      });
      if (matches.length >= maxResults) break;
    }
    if (matches.length >= maxResults) break;
  }

  return {
    summary: `search_code · "${query}" · ${matches.length} match(es) in ${filesSearched} file(s)`,
    data: {
      query,
      pathPrefix: prefix ?? null,
      filesSearched,
      matchCount: matches.length,
      truncated: matches.length >= maxResults,
      matches,
    },
  };
}

async function dbOverview(): Promise<ToolOutcome> {
  const db = await getDb();
  if (!db) {
    return {
      summary: "db_overview · MongoDB not configured",
      data: { configured: false, note: "MONGODB_URI is not set; the static catalogue is the active source." },
    };
  }
  const collections: Array<{ name: string; count: number }> = [];
  for (const name of KNOWN_COLLECTIONS) {
    try {
      collections.push({ name, count: await db.collection(name).estimatedDocumentCount() });
    } catch {
      collections.push({ name, count: -1 });
    }
  }
  return {
    summary: `db_overview · ${collections.map((entry) => `${entry.name}:${entry.count}`).join(" · ")}`,
    data: { configured: true, database: DB_NAME, collections },
  };
}

async function listMovies(args: Record<string, unknown>): Promise<ToolOutcome> {
  const limit = argNumber(args, "limit", 20, 1, 50);
  const filters = {
    query: argString(args, "query"),
    year: args.year === undefined ? undefined : String(args.year),
    tag: argString(args, "tag"),
    quality: argString(args, "quality"),
  };
  const requestedSource = argString(args, "source") ?? "auto";

  if (requestedSource !== "catalog") {
    const db = await getDb();
    if (db) {
      const docs = await db
        .collection("movies")
        .find({}, { projection: { title: 1, year: 1, tags: 1, qualityBadges: 1, thumbnailUrl: 1, trailerUrl: 1, watchUrl: 1 } })
        .limit(500)
        .toArray();
      const matched = docs.filter((doc) => movieMatches(doc as Record<string, unknown>, filters));
      const movies = matched.slice(0, limit).map((doc) => compactMovie(doc as Record<string, unknown>, "db"));
      return {
        summary: `list_movies · db · ${movies.length}/${matched.length} matched`,
        data: { source: "db", totalScanned: docs.length, totalMatched: matched.length, returned: movies.length, movies },
      };
    }
    if (requestedSource === "db") {
      return {
        summary: "list_movies · MongoDB not configured",
        data: { source: "db", configured: false, movies: [] },
      };
    }
  }

  const matched = CATALOG.filter((movie) => movieMatches(movie, filters));
  const movies = matched.slice(0, limit).map((movie) => compactMovie(movie as unknown as Record<string, unknown>, "catalog"));
  return {
    summary: `list_movies · catalog · ${movies.length}/${matched.length} matched`,
    data: { source: "catalog", totalScanned: CATALOG.length, totalMatched: matched.length, returned: movies.length, movies },
  };
}

async function getMovie(args: Record<string, unknown>): Promise<ToolOutcome> {
  const id = argString(args, "id");
  if (!id) throw new Error("get_movie needs an id");

  if (ObjectId.isValid(id)) {
    const db = await getDb();
    if (db) {
      const doc = await db.collection("movies").findOne({ _id: new ObjectId(id) });
      if (doc) {
        return {
          summary: `get_movie · db · ${String((doc as { title?: string }).title ?? id)}`,
          data: { source: "db", movie: compactMovie(doc as Record<string, unknown>, "db") },
        };
      }
    }
  }

  const item = CATALOG.find((movie) => movie.id === id);
  if (!item) throw new Error(`Movie not found by id: ${id}`);
  return {
    summary: `get_movie · catalog · ${item.title}`,
    data: {
      source: "catalog",
      movie: {
        id: item.id,
        title: item.title,
        year: item.year,
        tags: item.tags,
        genre: item.genre,
        quality: item.quality,
        runtime: item.runtime,
        studio: item.studio,
        director: item.director,
        stars: item.stars,
        poster: item.poster,
        description: item.description,
      },
    },
  };
}

async function getCatalogStats(): Promise<ToolOutcome> {
  const byYear = new Map<string, number>();
  const byTag = new Map<string, number>();
  for (const movie of CATALOG) {
    const year = String(movie.year ?? "unknown");
    byYear.set(year, (byYear.get(year) ?? 0) + 1);
    for (const tag of movie.tags ?? []) {
      byTag.set(tag, (byTag.get(tag) ?? 0) + 1);
    }
  }
  const years = [...byYear.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12);
  const tags = [...byTag.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);

  const db = await getDb();
  let dbCount: number | null = null;
  if (db) {
    try {
      dbCount = await db.collection("movies").estimatedDocumentCount();
    } catch {
      dbCount = null;
    }
  }

  return {
    summary: `get_catalog_stats · ${CATALOG.length} static · ${dbCount ?? "no"} db`,
    data: {
      staticCatalog: {
        total: CATALOG.length,
        years: Object.fromEntries(years),
        topTags: Object.fromEntries(tags),
      },
      database: { configured: Boolean(db), movies: dbCount },
    },
  };
}

async function getSettings(): Promise<ToolOutcome> {
  try {
    const view = await getSettingsView();
    return {
      summary: `get_settings · ${view.storage} · active ${view.activeProvider}`,
      data: {
        storage: view.storage,
        writable: view.writable,
        encryptionReady: view.encryptionReady,
        activeProvider: view.activeProvider,
        autoRefresh: view.autoRefresh,
        sectionOrder: view.sectionOrder,
        promptOverrides: view.promptOverrides,
        providers: {
          gemini: { configured: view.providers.gemini.configured, source: view.providers.gemini.source, model: view.providers.gemini.model },
          grok: { configured: view.providers.grok.configured, source: view.providers.grok.source, model: view.providers.grok.model },
          groq: { configured: view.providers.groq.configured, source: view.providers.groq.source, model: view.providers.groq.model },
        },
        error: view.error,
      },
    };
  } catch (error) {
    return {
      summary: "get_settings · unavailable",
      data: { error: (error as Error).message },
    };
  }
}

async function getHealth(args: Record<string, unknown>): Promise<ToolOutcome> {
  const status = argString(args, "status");
  const decision = argString(args, "decision");
  const limit = argNumber(args, "limit", 15, 1, 50);

  try {
    const view = await getHealthView();
    const entries = view.entries
      .filter((entry) => (status ? entry.status === status : true))
      .filter((entry) => (decision ? entry.decision === decision : true))
      .slice(0, limit)
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        year: entry.year,
        status: entry.status,
        reason: entry.reason,
        decision: entry.decision,
        hidden: entry.hidden,
        checkedAt: entry.checkedAt,
        replacement: entry.replacement
          ? { videoId: entry.replacement.videoId, title: entry.replacement.title, score: entry.replacement.score }
          : undefined,
      }));
    return {
      summary: `get_health · ${view.counts.dead} dead · ${view.counts.unverified} unverified · ${view.counts.pendingDecision} pending`,
      data: {
        storage: view.storage,
        updatedAt: view.updatedAt,
        catalog: view.catalog,
        counts: view.counts,
        lastRun: view.lastRun
          ? {
              startedAt: view.lastRun.startedAt,
              finishedAt: view.lastRun.finishedAt,
              provider: view.lastRun.provider,
              checked: view.lastRun.checked,
              ok: view.lastRun.ok,
              dead: view.lastRun.dead,
              healed: view.lastRun.healed,
              hidden: view.lastRun.hidden,
              providerError: view.lastRun.providerError
                ? clip(view.lastRun.providerError, 160)
                : undefined,
            }
          : null,
        returned: entries.length,
        entries,
      },
    };
  } catch (error) {
    return {
      summary: "get_health · unavailable",
      data: { error: (error as Error).message },
    };
  }
}

async function getActivity(args: Record<string, unknown>): Promise<ToolOutcome> {
  const limit = argNumber(args, "limit", 8, 1, 20);
  try {
    const runs = await getRuns(limit);
    const rows = runs.map((run) => ({
      id: run.id,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      trigger: run.trigger,
      kind: run.kind ?? "hero",
      provider: run.provider,
      model: run.model,
      status: run.status,
      summary: run.summary,
      providerError: run.providerError ? clip(run.providerError, 200) : undefined,
    }));
    return {
      summary: `get_activity · ${rows.length} run(s)`,
      data: { returned: rows.length, runs: rows },
    };
  } catch (error) {
    return {
      summary: "get_activity · unavailable",
      data: { error: (error as Error).message },
    };
  }
}

const RUNNERS: Record<string, (args: Record<string, unknown>) => Promise<ToolOutcome>> = {
  project_map: projectMap,
  list_files: listFiles,
  read_file: readFile,
  search_code: searchCode,
  db_overview: dbOverview,
  list_movies: listMovies,
  get_movie: getMovie,
  get_catalog_stats: getCatalogStats,
  get_settings: getSettings,
  get_health: getHealth,
  get_activity: getActivity,
};

export async function runTool(name: string, rawArgs: unknown): Promise<ToolOutcome> {
  const runner = RUNNERS[name];
  if (!runner) throw new Error(`Unknown tool: ${name}`);
  const args = rawArgs && typeof rawArgs === "object" ? (rawArgs as Record<string, unknown>) : {};
  return runner(args);
}

/** Short, safe summary of tool args for traces and logs. */
export function summarizeArgs(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const entries = Object.entries(args as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return `${key}=${clip(text ?? "", 60)}`;
    });
  return clip(entries.join(" "), 160);
}

export function resetToolCache(): void {
  // Phase 1 tools are stateless; kept so tests and future cached tools share a hook.
}
