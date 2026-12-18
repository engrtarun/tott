const GITHUB_API = "https://api.github.com";
const API_VERSION = "2022-11-28";

/**
 * GitHub-backed JSON storage.
 *
 * Cloudflare Pages has no writable filesystem, so the deployed app needs an
 * external store. Instead of MongoDB, the repo itself can hold the runtime
 * state (hero lineup, run history, encrypted admin settings) as small JSON
 * files. The app talks to the GitHub Contents API with a fine-grained token
 * that only has read/write access to this repository.
 *
 * Commits start with "[Skip CI]" so Cloudflare Pages does not rebuild the
 * site every time the state changes.
 */
export type GitHubConfig = {
  token: string;
  repo: string;
  branch?: string;
  pathPrefix: string;
};

export function githubConfig(): GitHubConfig | null {
  const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "").trim();
  const repo = (process.env.GITHUB_REPO || "").trim();
  if (!token || !repo) return null;
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) return null;

  const branch = (process.env.GITHUB_BRANCH || "").trim();
  const pathPrefix = (process.env.GITHUB_STATE_PATH || "data/runtime")
    .trim()
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");

  return { token, repo, branch: branch || undefined, pathPrefix };
}

export function githubStorageAvailable(): boolean {
  return githubConfig() !== null;
}

/**
 * Branch generated artwork is committed to.
 *
 * Binary blobs never belong on the release branch: every poster would ride
 * along in every clone and in Pages' build context. `GITHUB_ARTWORK_BRANCH`
 * moves them to their own branch (created from main, so files committed there
 * before the split stay readable), and a weekly workflow squashes that
 * branch's history so it cannot grow without bound.
 *
 * Unset = fall back to the configured state branch (previous behaviour).
 */
export function artworkBranch(): string | undefined {
  const explicit = (process.env.GITHUB_ARTWORK_BRANCH || "").trim();
  if (explicit) return explicit;
  return githubConfig()?.branch;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    // GitHub's REST API rejects requests without a User-Agent. Node's fetch
    // sends a default one, Cloudflare Workers' fetch does not.
    "User-Agent": "tott-trailer-store",
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": API_VERSION,
  };
}

function filePath(config: GitHubConfig, name: string): string {
  return [config.pathPrefix, name].filter(Boolean).join("/").replace(/\/+/g, "/");
}

function contentsUrl(config: GitHubConfig, name: string): string {
  return new URL(`/repos/${config.repo}/contents/${filePath(config, name)}`, GITHUB_API).toString();
}

type GitHubContent = { sha: string; content: string };

// Reads are cached briefly so homepage renders do not burn GitHub API
// rate limit (5000 req/h) on every request. Writes update the entry, so
// the admin panel never sees its own save as stale.
const READ_TTL_MS = 30_000;
const readCache = new Map<string, { at: number; value: unknown }>();

function cacheGet<T>(name: string): T | undefined {
  const hit = readCache.get(name);
  if (!hit) return undefined;
  if (Date.now() - hit.at > READ_TTL_MS) {
    readCache.delete(name);
    return undefined;
  }
  return hit.value as T;
}

function cacheSet(name: string, value: unknown): void {
  readCache.set(name, { at: Date.now(), value });
}

async function readContent(
  config: GitHubConfig,
  name: string,
): Promise<{ sha: string; value: string } | null> {
  const url = new URL(contentsUrl(config, name));
  if (config.branch) url.searchParams.set("ref", config.branch);

  const response = await fetch(url.toString(), {
    headers: githubHeaders(config.token),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    const raw = await response.text();
    throw new Error(`GitHub ${response.status}: ${raw.slice(0, 300)}`);
  }

  const body = (await response.json()) as GitHubContent;
  const value = Buffer.from((body.content ?? "").replace(/\n/g, ""), "base64").toString("utf8");
  return { sha: body.sha, value };
}

export async function readGitHubJson<T>(name: string, fallback: T): Promise<T> {
  const config = githubConfig();
  if (!config) return fallback;

  const cached = cacheGet<T>(name);
  if (cached !== undefined) return cached;

  const content = await readContent(config, name);
  if (!content) {
    cacheSet(name, fallback);
    return fallback;
  }
  try {
    const value = JSON.parse(content.value) as T;
    cacheSet(name, value);
    return value;
  } catch {
    // A corrupt file should behave like "nothing stored yet".
    cacheSet(name, fallback);
    return fallback;
  }
}

/**
 * Same as readGitHubJson but always hits GitHub. Used by the multi-step
 * prepare job, where each Worker invocation must see the previous step's
 * write even if an isolate still has a 30-second read-cache entry.
 */
export async function readGitHubJsonFresh<T>(name: string, fallback: T): Promise<T> {
  const config = githubConfig();
  if (!config) return fallback;

  const content = await readContent(config, name);
  if (!content) {
    cacheSet(name, fallback);
    return fallback;
  }
  try {
    const value = JSON.parse(content.value) as T;
    cacheSet(name, value);
    return value;
  } catch {
    cacheSet(name, fallback);
    return fallback;
  }
}

export async function writeGitHubBinary(
  path: string,
  bytes: Uint8Array,
  message: string,
  /** Branch override; defaults to the configured state branch. */
  branch?: string,
  options: {
    /**
     * The caller knows this path is new (for example a poster named after a
     * fresh queue id). Skip the existence probe and try a direct create,
     * falling back to a sha lookup only when GitHub says the file exists.
     */
    createOnly?: boolean;
  } = {},
): Promise<void> {
  const config = githubConfig();
  if (!config) {
    throw new Error("GitHub storage is not configured (set GITHUB_TOKEN and GITHUB_REPO).");
  }
  const target = branch || config.branch;

  const clean = path.replace(/^\/+/, "");
  const url = new URL(`/repos/${config.repo}/contents/${clean}`, GITHUB_API).toString();
  const content = Buffer.from(bytes).toString("base64");
  const commitMessage = `[Skip CI] ${message}`.slice(0, 200);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let sha: string | undefined;
    if (options.createOnly && attempt === 0) {
      // Optimistic create: no GET, so a fresh poster costs one subrequest.
    } else {
      try {
        const existing = await fetch(
          `${url}${target ? `?ref=${encodeURIComponent(target)}` : ""}`,
          { headers: githubHeaders(config.token), signal: AbortSignal.timeout(20_000) },
        );
        if (existing.ok) sha = ((await existing.json()) as GitHubContent).sha;
      } catch {
        // Treat an unreadable existing file as a new one.
      }
    }

    const response = await fetch(url, {
      method: "PUT",
      headers: { ...githubHeaders(config.token), "Content-Type": "application/json" },
      body: JSON.stringify({
        message: commitMessage,
        content,
        ...(target ? { branch: target } : {}),
        ...(sha ? { sha } : {}),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (response.ok) return;

    const raw = await response.text();
    if ((response.status === 409 || response.status === 422) && attempt === 0) continue;
    throw new Error(`GitHub ${response.status}: ${raw.slice(0, 300)}`);
  }
}

/** File names sitting directly under a repo directory (for pruning). */
export async function listGitHubDir(dir: string, branch?: string): Promise<string[]> {
  const config = githubConfig();
  if (!config) return [];
  const target = branch || config.branch;
  const url = new URL(`/repos/${config.repo}/contents/${dir}`, GITHUB_API);
  if (target) url.searchParams.set("ref", target);

  const response = await fetch(url.toString(), {
    headers: githubHeaders(config.token),
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return [];
  if (!response.ok) return [];

  const body = (await response.json().catch(() => null)) as
    | Array<{ name?: string; type?: string }>
    | null;
  if (!Array.isArray(body)) return [];
  return body
    .filter((entry) => entry?.type === "file" && typeof entry.name === "string")
    .map((entry) => entry.name as string);
}

/**
 * Removes a committed file. Best effort on purpose: a prune that fails must
 * never fail the persist that just wrote the new image.
 */
export async function deleteGitHubFile(
  path: string,
  message: string,
  branch?: string,
): Promise<boolean> {
  const config = githubConfig();
  if (!config) return false;
  const target = branch || config.branch;
  const clean = path.replace(/^\/+/, "");

  try {
    const url = new URL(`/repos/${config.repo}/contents/${clean}`, GITHUB_API);
    if (target) url.searchParams.set("ref", target);
    const existing = await fetch(url.toString(), {
      headers: githubHeaders(config.token),
      signal: AbortSignal.timeout(20_000),
    });
    if (!existing.ok) return false;
    const { sha } = (await existing.json()) as GitHubContent;

    const response = await fetch(url.toString(), {
      method: "DELETE",
      headers: { ...githubHeaders(config.token), "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `[Skip CI] ${message}`.slice(0, 200),
        sha,
        ...(target ? { branch: target } : {}),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function writeGitHubJson(
  name: string,
  value: unknown,
  message: string,
): Promise<void> {
  const config = githubConfig();
  if (!config) {
    throw new Error("GitHub storage is not configured (set GITHUB_TOKEN and GITHUB_REPO).");
  }

  const content = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8").toString("base64");
  const commitMessage = `[Skip CI] ${message}`.slice(0, 200);

  // Contents API needs the current blob sha when updating. One retry covers
  // the small race between another writer (or an earlier request) and us.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = await readContent(config, name).catch(() => null);
    const payload: Record<string, unknown> = {
      message: commitMessage,
      content,
      ...(config.branch ? { branch: config.branch } : {}),
      ...(existing?.sha ? { sha: existing.sha } : {}),
    };

    const response = await fetch(contentsUrl(config, name), {
      method: "PUT",
      headers: {
        ...githubHeaders(config.token),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
    if (response.ok) {
      cacheSet(name, value);
      return;
    }

    const raw = await response.text();
    // 409 (conflict) / 422 (sha no longer matches) -> refetch and retry.
    if ((response.status === 409 || response.status === 422) && attempt === 0) continue;
    throw new Error(`GitHub ${response.status}: ${raw.slice(0, 300)}`);
  }
}
