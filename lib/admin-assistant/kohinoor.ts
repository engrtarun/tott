// Kohinoor — explicit Qwen image generation through the local Qwen bridge.
//
// Hard rule: this module NEVER falls back to Workers AI or Pollinations. If the
// bridge is offline, the Qwen session is revoked, or the bridge reports it
// answered with a non-Qwen provider, the caller gets a clear error instead of
// different artwork.

import { artworkPrompt, imageBridgeConfigured, imageBridgeUrl, posterPrompt, type ImageAspectRatio } from "@/lib/image-gen";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const GENERATE_TIMEOUT_MS = Number(process.env.QWEN_GENERATE_TIMEOUT_MS) > 0
  ? Number(process.env.QWEN_GENERATE_TIMEOUT_MS)
  : 420_000;

function bridgeHeaders(): Record<string, string> {
  const token = process.env.QWEN_BRIDGE_TOKEN || process.env.QWEN_IMAGE_TOKEN || "";
  return token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {};
}

function sniffContentType(bytes: Uint8Array, fallback: string): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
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
  return fallback.startsWith("image/") ? fallback : "image/png";
}

function isPublicImageUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local")) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  return true;
}

export type KohinoorHealth = {
  configured: boolean;
  online: boolean;
  provider?: string;
  qwenAuthenticated?: boolean;
  supportsImage?: boolean;
  model?: string;
  error?: string;
};

export async function kohinoorHealth(timeoutMs = 4000): Promise<KohinoorHealth> {
  const configured = imageBridgeConfigured();
  const bridge = imageBridgeUrl();
  try {
    const response = await fetch(`${bridge}/health`, {
      headers: bridgeHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { configured, online: false, error: `Bridge returned HTTP ${response.status}` };
    }
    const body = (await response.json()) as Record<string, unknown>;
    const authenticated = Boolean(body.qwen_authenticated);
    const provider = typeof body.provider === "string" ? body.provider : undefined;
    const revoked = provider === "qwen" && !authenticated;
    return {
      configured,
      online: true,
      ...(provider ? { provider } : {}),
      qwenAuthenticated: authenticated,
      supportsImage: Boolean(body.supports_image),
      ...(typeof body.model === "string" ? { model: body.model } : {}),
      ...(revoked ? { error: "Qwen session revoked — run npm run qwen:session" } : {}),
    };
  } catch (error) {
    return {
      configured,
      online: false,
      error:
        configured
          ? `Qwen bridge unreachable at ${bridge}: ${(error as Error).message}`.slice(0, 240)
          : `QWEN_IMAGE_URL is not configured (default ${bridge} is only used in local dev)`,
    };
  }
}

export type KohinoorImage = {
  url: string;
  dataUrl: string;
  contentType: string;
  bytes: number;
  provider: string;
};

export type KohinoorGenerateInput = {
  prompt: string;
  aspectRatio?: ImageAspectRatio;
  /** Public https URL or base64 data URL for outpaint/img2img. */
  image?: string;
  model?: string;
};

/** Direct Qwen bridge call. Refuses any non-Qwen bridge answer. */
export async function kohinoorGenerate(input: KohinoorGenerateInput): Promise<KohinoorImage> {
  const prompt = input.prompt.trim();
  if (prompt.length < 3) throw new Error("Prompt is too short");
  if (!imageBridgeConfigured()) {
    throw new Error("Qwen image bridge is not configured (set QWEN_IMAGE_URL)");
  }
  const bridge = imageBridgeUrl();
  const aspectRatio = input.aspectRatio ?? "2:3";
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
      aspect_ratio: aspectRatio,
      response_format: "url",
      ...(input.image ? { image: input.image } : {}),
      ...(input.model || process.env.QWEN_IMAGE_MODEL
        ? { model: input.model || process.env.QWEN_IMAGE_MODEL }
        : {}),
    }),
    signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
  });

  const raw = await response.text();
  if (!response.ok) {
    let detail = raw.slice(0, 300);
    try {
      const body = JSON.parse(raw) as { error?: { message?: string } };
      if (body.error?.message) detail = body.error.message;
    } catch {
      // keep raw prefix
    }
    if (/session|revoked|login|token|auth/i.test(detail)) {
      throw new Error(`Qwen session error: ${detail} — run npm run qwen:session`);
    }
    throw new Error(`Qwen bridge ${response.status}: ${detail}`);
  }

  let body: { data?: Array<{ url?: string; b64_json?: string }>; provider?: string };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    throw new Error("Qwen bridge returned invalid JSON");
  }
  const provider = typeof body.provider === "string" && body.provider ? body.provider : "qwen";
  if (provider !== "qwen") {
    throw new Error(
      `Qwen bridge answered with "${provider}" instead of Qwen — set QWEN_IMAGE_PROVIDER=qwen on the bridge`,
    );
  }
  const first = body.data?.[0];
  if (!first) throw new Error("Qwen returned no image");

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
      provider: "qwen",
    };
  }

  const url = first.url;
  if (typeof url !== "string" || !isPublicImageUrl(url)) {
    throw new Error("Qwen returned an unusable image URL");
  }
  const download = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!download.ok) throw new Error(`Qwen image download failed: HTTP ${download.status}`);
  const bytes = Buffer.from(await download.arrayBuffer());
  if (bytes.length === 0) throw new Error("Qwen returned an empty image");
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("Qwen image is larger than 8 MB");
  const contentType = sniffContentType(bytes, download.headers.get("content-type") || "image/png");
  return {
    url,
    dataUrl: `data:${contentType};base64,${bytes.toString("base64")}`,
    contentType,
    bytes: bytes.length,
    provider: "qwen",
  };
}

export type KohinoorPromptInput = {
  title: string;
  year?: string | number;
  genre?: string;
  tags?: string[];
  style?: "clean" | "preserve" | "standard";
  ratio?: ImageAspectRatio;
  templates?: Partial<Record<"clean" | "preserve" | "standard", string>>;
  /** "poster" uses posterPrompt + templates; "hero" uses artworkPrompt. */
  kind?: "poster" | "hero";
  promptOverride?: string;
};

export function kohinoorPrompt(input: KohinoorPromptInput): {
  prompt: string;
  ratio: ImageAspectRatio;
  style: string;
  kind: "poster" | "hero";
} {
  const ratio = input.ratio ?? (input.kind === "hero" ? "16:9" : "2:3");
  if (input.promptOverride?.trim()) {
    return {
      prompt: input.promptOverride.trim().slice(0, 4000),
      ratio,
      style: input.style ?? "custom",
      kind: input.kind ?? "poster",
    };
  }
  if (input.kind === "hero") {
    return {
      prompt: artworkPrompt({
        title: input.title,
        year: input.year,
        genre: input.genre,
        tags: input.tags,
      }),
      ratio,
      style: "hero",
      kind: "hero",
    };
  }
  const style = input.style ?? "standard";
  return {
    prompt: posterPrompt({ title: input.title, year: input.year }, style, ratio, input.templates),
    ratio,
    style,
    kind: "poster",
  };
}
