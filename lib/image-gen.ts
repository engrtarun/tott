/**
 * Image generation through the qwen-reverse bridge.
 *
 * The bridge (scripts/qwen-bridge.py) exposes an OpenAI-compatible
 * POST /v1/images/generations endpoint. It has to run somewhere this app can
 * reach: 127.0.0.1 during local development, or a tunnel URL in production.
 *
 * Nothing here is imported by client components — the bridge URL and token stay
 * on the server.
 */
const DEFAULT_BRIDGE = "http://127.0.0.1:8090";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const GENERATE_TIMEOUT_MS = 420_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;

export type ImageAspectRatio = "2:3" | "16:9" | "1:1";

export type GeneratedImage = {
  /** CDN URL returned by Qwen; empty when the bridge answered with base64. */
  url: string;
  /** Downloaded copy, ready to store as a poster without a second request. */
  dataUrl: string;
  contentType: string;
  bytes: number;
};

export type BridgeHealth = {
  online: boolean;
  bridge: string;
  model?: string;
  error?: string;
};

export function imageBridgeUrl(): string {
  const configured = (process.env.QWEN_IMAGE_URL || "").trim();
  return (configured || DEFAULT_BRIDGE).replace(/\/+$/, "");
}

/**
 * The trailer automation only spends a subrequest on artwork when a bridge was
 * configured on purpose. Local development can still use the default URL
 * through the admin panel, which reports "offline" instead of failing.
 */
export function imageBridgeConfigured(): boolean {
  return Boolean((process.env.QWEN_IMAGE_URL || "").trim());
}

function bridgeHeaders(): Record<string, string> {
  const token = (process.env.QWEN_IMAGE_TOKEN || "").trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function aspectSize(ratio: ImageAspectRatio): string {
  // qwen-reverse maps `size` to one of 1:1 / 4:3 / 3:4 / 16:9 / 9:16. Anything it
  // does not recognise silently becomes a square, so every value below is one of
  // the strings its mapper understands. 3:4 is the closest vertical ratio to a
  // 2:3 movie poster; cards crop with object-cover.
  if (ratio === "16:9") return "1792x1024";
  if (ratio === "1:1") return "1024x1024";
  return "768x1024";
}

export async function bridgeHealth(timeoutMs = 5000): Promise<BridgeHealth> {
  const bridge = imageBridgeUrl();
  try {
    const response = await fetch(`${bridge}/health`, {
      headers: bridgeHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { online: false, bridge, error: `Bridge returned HTTP ${response.status}` };
    }
    const body = (await response.json().catch(() => ({}))) as { model?: unknown };
    return {
      online: true,
      bridge,
      model: typeof body.model === "string" ? body.model : undefined,
    };
  } catch (error) {
    return { online: false, bridge, error: (error as Error).message };
  }
}

function sniffContentType(bytes: Uint8Array, fallback: string): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return fallback.startsWith("image/") ? fallback : "image/jpeg";
}

function isPublicImageUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local")) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  return true;
}

export async function generateImage(options: {
  prompt: string;
  aspectRatio?: ImageAspectRatio;
}): Promise<GeneratedImage> {
  const prompt = options.prompt.trim();
  if (prompt.length < 3) throw new Error("Prompt is too short");
  const aspectRatio = options.aspectRatio ?? "2:3";
  const bridge = imageBridgeUrl();

  const response = await fetch(`${bridge}/v1/images/generations`, {
    method: "POST",
    headers: {
      ...bridgeHeaders(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      prompt,
      n: 1,
      size: aspectSize(aspectRatio),
      aspect_ratio: aspectRatio,
      response_format: "url",
      ...(process.env.QWEN_IMAGE_MODEL ? { model: process.env.QWEN_IMAGE_MODEL } : {}),
    }),
    signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
  });

  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`Qwen bridge ${response.status}: ${raw.slice(0, 300)}`);
  }

  let body: { data?: Array<{ url?: string; b64_json?: string }> };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    throw new Error("Qwen bridge returned invalid JSON");
  }

  const first = body.data?.[0];
  if (!first) throw new Error("Qwen bridge returned no image");

  if (typeof first.b64_json === "string" && first.b64_json) {
    const bytes = Buffer.from(first.b64_json, "base64");
    if (bytes.length === 0) throw new Error("Qwen returned an empty image");
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error("Qwen image is larger than 8 MB");
    const contentType = sniffContentType(bytes, "image/png");
    return {
      url: "",
      dataUrl: `data:${contentType};base64,${bytes.toString("base64")}`,
      contentType,
      bytes: bytes.length,
    };
  }

  const url = first.url;
  if (typeof url !== "string" || !isPublicImageUrl(url)) {
    throw new Error("Qwen returned an unusable image URL");
  }

  const download = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!download.ok) throw new Error(`Image download failed: HTTP ${download.status}`);
  const buffer = Buffer.from(await download.arrayBuffer());
  if (buffer.length === 0) throw new Error("Qwen returned an empty image");
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error("Qwen image is larger than 8 MB");
  const contentType = sniffContentType(
    buffer,
    download.headers.get("content-type") || "image/png",
  );

  return {
    url,
    dataUrl: `data:${contentType};base64,${buffer.toString("base64")}`,
    contentType,
    bytes: buffer.length,
  };
}

/** Prompt used for hero backdrops when a slide has no artwork yet. */
export function artworkPrompt(item: {
  title: string;
  year?: string | number;
  genre?: string;
  tags?: string[];
}): string {
  const year = item.year ? ` (${item.year})` : "";
  const genre = item.genre ? `${item.genre}.` : "";
  return [
    `Cinematic widescreen key art for the film "${item.title}"${year}.`,
    genre,
    "Premium streaming-service backdrop, dramatic cinematic lighting, rich colour, photorealistic, 16:9 composition with the subject slightly off-centre and room for interface text on the left.",
    "No text, no titles, no logos, no watermarks, no borders.",
  ]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
