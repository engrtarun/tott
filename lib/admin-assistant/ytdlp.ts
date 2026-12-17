// yt-dlp tool-runner client for AdminAssistant.
//
// Cloudflare Workers cannot spawn binaries, so yt-dlp lives in an external tool
// runner (ASSISTANT_TOOL_RUNNER_URL + ASSISTANT_TOOL_RUNNER_TOKEN). Every call
// fails softly with a clear "runner unavailable" message so chat never breaks
// when the sidecar is offline.

const DEFAULT_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"];

export type YtdlpHealth = {
  configured: boolean;
  online: boolean;
  downloadEnabled?: boolean;
  ytdlpVersion?: string;
  ffmpeg?: boolean;
  jsRuntime?: boolean;
  error?: string;
};

function runnerBase(): string {
  return (process.env.ASSISTANT_TOOL_RUNNER_URL || "").trim().replace(/\/+$/, "");
}

function runnerConfigured(): boolean {
  return Boolean(runnerBase());
}

function runnerHeaders(): Record<string, string> {
  const token = (process.env.ASSISTANT_TOOL_RUNNER_TOKEN || "").trim();
  return {
    Accept: "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function allowedHosts(): string[] {
  const raw = process.env.YTDLP_ALLOWED_HOSTS || process.env.YOUTUBE_HOSTS || "";
  const extra = raw
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set([...DEFAULT_HOSTS, ...extra])];
}

/** Validate a video URL before it reaches the runner. */
export function validateVideoUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("Invalid video URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Only http(s) video URLs are allowed");
  }
  const host = url.hostname.toLowerCase();
  const hosts = allowedHosts();
  const allowed = hosts.some((entry) => host === entry || host.endsWith(`.${entry}`));
  if (!allowed) {
    throw new Error(`Host "${host}" is not in the yt-dlp allowlist (${hosts.slice(0, 6).join(", ")})`);
  }
  if (url.username || url.password) throw new Error("URLs with credentials are not allowed");
  return url;
}

export async function ytdlpHealth(timeoutMs = 3500): Promise<YtdlpHealth> {
  const configured = runnerConfigured();
  if (!configured) {
    return { configured: false, online: false, error: "ASSISTANT_TOOL_RUNNER_URL is not configured" };
  }
  try {
    const response = await fetch(`${runnerBase()}/health`, {
      headers: runnerHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { configured, online: false, error: `Tool runner returned HTTP ${response.status}` };
    }
    const body = (await response.json()) as Record<string, unknown>;
    return {
      configured,
      online: Boolean(body.ok),
      downloadEnabled: Boolean(body.downloads_enabled),
      ...(typeof body.ytdlp_version === "string" ? { ytdlpVersion: body.ytdlp_version } : {}),
      ffmpeg: Boolean(body.ffmpeg),
      jsRuntime: Boolean(body.js_runtime),
      ...(!body.ok ? { error: "Tool runner reported not ok" } : {}),
    };
  } catch (error) {
    return {
      configured,
      online: false,
      error: `Tool runner unreachable at ${runnerBase()}: ${(error as Error).message}`.slice(0, 240),
    };
  }
}

async function runnerPost<T>(path: string, body: Record<string, unknown>, timeoutMs: number): Promise<T> {
  if (!runnerConfigured()) {
    throw new Error("yt-dlp runner unavailable (set ASSISTANT_TOOL_RUNNER_URL)");
  }
  const response = await fetch(`${runnerBase()}${path}`, {
    method: "POST",
    headers: { ...runnerHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await response.text();
  if (!response.ok) {
    let detail = raw.slice(0, 240);
    try {
      const parsed = JSON.parse(raw) as { detail?: string; error?: string };
      if (parsed.detail || parsed.error) detail = parsed.detail || parsed.error || detail;
    } catch {
      // keep prefix
    }
    throw new Error(`yt-dlp runner ${response.status}: ${detail}`);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error("yt-dlp runner returned invalid JSON");
  }
}

export type YtdlpInfo = {
  id?: string;
  title?: string;
  uploader?: string;
  duration?: number;
  uploadDate?: string;
  thumbnail?: string;
  webpageUrl?: string;
  formatsSummary?: unknown;
  subtitlesAvailable?: boolean;
};

export async function ytdlpInfo(url: string): Promise<YtdlpInfo> {
  const validated = validateVideoUrl(url);
  return runnerPost<YtdlpInfo>("/tools/ytdlp/info", { url: validated.toString() }, 35_000);
}

export async function ytdlpSearch(query: string, limit = 5): Promise<{
  results: Array<{
    id?: string;
    title?: string;
    url?: string;
    duration?: number;
    channel?: string;
    thumbnail?: string;
  }>;
}> {
  const clean = query.replace(/[\r\n\t]+/g, " ").trim().slice(0, 120);
  if (!clean) throw new Error("ytdlp_search needs a query");
  return runnerPost("/tools/ytdlp/search", { query: clean, limit: Math.max(1, Math.min(10, limit)) }, 35_000);
}

export async function ytdlpStartDownload(input: {
  url: string;
  mode: "video" | "audio";
  maxHeight?: number;
  subtitles?: boolean;
}): Promise<{ jobId: string }> {
  if (process.env.YTDLP_DOWNLOAD === "false") {
    throw new Error("Downloads are disabled on this deployment");
  }
  const validated = validateVideoUrl(input.url);
  const health = await ytdlpHealth();
  if (!health.online) throw new Error(health.error || "yt-dlp runner unavailable");
  if (!health.downloadEnabled) {
    throw new Error("Downloads are disabled on the tool runner (set YTDLP_ALLOW_DOWNLOAD=true)");
  }
  return runnerPost<{ jobId: string }>(
    "/tools/ytdlp/download",
    {
      url: validated.toString(),
      mode: input.mode === "audio" ? "audio" : "video",
      ...(input.maxHeight ? { maxHeight: Math.max(144, Math.min(2160, Math.round(input.maxHeight))) } : {}),
      ...(input.subtitles ? { subtitles: true } : {}),
    },
    30_000,
  );
}

export async function ytdlpJobStatus(jobId: string): Promise<{
  status: string;
  progress?: number;
  result?: unknown;
  error?: string;
}> {
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(jobId)) throw new Error("Invalid job id");
  if (!runnerConfigured()) throw new Error("yt-dlp runner unavailable");
  const response = await fetch(`${runnerBase()}/tools/ytdlp/jobs/${jobId}`, {
    headers: runnerHeaders(),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`yt-dlp runner ${response.status}`);
  return (await response.json()) as { status: string; progress?: number; result?: unknown; error?: string };
}

export function ytdlpConfigured(): boolean {
  return runnerConfigured();
}
