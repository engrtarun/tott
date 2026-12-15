/**
 * Image generation for posters and hero backdrops.
 *
 * Two providers, chosen automatically:
 *
 *  1. Workers AI (`env.AI`, model @cf/black-forest-labs/flux-2-klein-9b).
 *     Runs inside the deployed Worker itself — no bridge, no tunnel, no
 *     captcha. This is the production path: it accepts a reference image, so a
 *     16:9 thumbnail can be outpainted into a real 2:3 poster with the actors
 *     and title lettering preserved. The input has to be multipart; the model
 *     rejects a plain JSON body with "required properties at '/' are multipart".
 *
 *  2. The local qwen-reverse bridge (scripts/qwen-bridge.py), used by
 *     `next dev` and by anyone who has not deployed yet. It is also the only
 *     fallback for a reference-image request, and only when QWEN_IMAGE_URL was
 *     configured on purpose — a silent text-to-image poster is worse than a
 *     visible error.
 *
 * Nothing here is imported by client components: the AI binding and the bridge
 * URL stay on the server.
 */
const DEFAULT_BRIDGE = "http://127.0.0.1:8090";
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const GENERATE_TIMEOUT_MS = 420_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const WORKERS_AI_DEFAULT_MODEL = "@cf/black-forest-labs/flux-2-klein-9b";

export type ImageAspectRatio = "2:3" | "16:9" | "1:1";

export type GeneratedImage = {
  /** CDN URL returned by the provider; empty when the answer was base64. */
  url: string;
  /** Downloaded copy, ready to store as a poster without a second request. */
  dataUrl: string;
  contentType: string;
  bytes: number;
  /** Which backend produced the bytes, for logs and the admin badge. */
  provider?: string;
};

export type BridgeHealth = {
  online: boolean;
  provider: "workers-ai" | "qwen-bridge" | "none";
  bridge: string;
  model?: string;
  supportsImage?: boolean;
  error?: string;
};

/** Minimal shape of the Workers AI binding; the real type lives in workers-types. */
type WorkersAi = {
  run(model: string, input: unknown): Promise<unknown>;
};

export function imageBridgeUrl(): string {
  const configured = (process.env.QWEN_IMAGE_URL || "").trim();
  return (configured || DEFAULT_BRIDGE).replace(/\/+$/, "");
}

/**
 * The trailer automation only spends a subrequest on artwork when a generator
 * was configured on purpose. Local development can still use the default URL
 * through the admin panel, which reports "offline" instead of failing.
 */
export function imageBridgeConfigured(): boolean {
  return Boolean((process.env.QWEN_IMAGE_URL || "").trim());
}

export function workersAiModel(): string {
  return (process.env.WORKERS_AI_IMAGE_MODEL || "").trim() || WORKERS_AI_DEFAULT_MODEL;
}

let aiCache: { value: WorkersAi | null; at: number } | null = null;

/**
 * The AI binding, resolved from the OpenNext request context.
 *
 * `next dev` has no Cloudflare context unless initOpenNextCloudflareForDev ran,
 * so a throw here simply means "no Workers AI, use the bridge". A negative
 * result is cached briefly to keep the import out of hot paths.
 */
async function workersAi(): Promise<WorkersAi | null> {
  const now = Date.now();
  if (aiCache && now - aiCache.at < 60_000) return aiCache.value;

  let value: WorkersAi | null = null;
  try {
    // Sync mode reads the context the OpenNext worker puts on globalThis and
    // throws straight away in `next dev`, where there is none. The async mode
    // would boot a wrangler platform proxy instead, which is not what a local
    // dev server should do just to answer a poster request.
    const mod = await import("@opennextjs/cloudflare");
    const context = mod.getCloudflareContext();
    const binding = (context?.env as Record<string, unknown> | undefined)?.AI;
    if (binding && typeof (binding as WorkersAi).run === "function") {
      value = binding as WorkersAi;
    }
  } catch {
    value = null;
  }
  aiCache = { value, at: now };
  return value;
}

/** True when this deployment can generate images without any external bridge. */
export async function imageGenAvailable(): Promise<boolean> {
  return (await workersAi()) !== null || imageBridgeConfigured();
}

function bridgeHeaders(): Record<string, string> {
  const token = (process.env.QWEN_IMAGE_TOKEN || "").trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function aspectSize(ratio: ImageAspectRatio): string {
  // The bridge forwards `aspect_ratio` verbatim, so this is a fallback for
  // providers that only read `size`.
  if (ratio === "16:9") return "1792x1024";
  if (ratio === "1:1") return "1024x1024";
  return "1024x1536";
}

/** Pixel size requested from Workers AI; FLUX.2 honours width/height exactly. */
export function workersAiSize(ratio: ImageAspectRatio): [number, number] {
  if (ratio === "16:9") return [1536, 864];
  if (ratio === "1:1") return [1024, 1024];
  return [1024, 1536];
}

export async function bridgeHealth(timeoutMs = 5000): Promise<BridgeHealth> {
  const bridge = imageBridgeUrl();
  const ai = await workersAi();
  if (ai) {
    return {
      online: true,
      provider: "workers-ai",
      bridge,
      model: workersAiModel(),
      // FLUX.2 klein takes up to four reference images.
      supportsImage: true,
    };
  }

  try {
    const response = await fetch(`${bridge}/health`, {
      headers: bridgeHeaders(),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return {
        online: false,
        provider: "none",
        bridge,
        error: `Bridge returned HTTP ${response.status}`,
      };
    }
    const body = (await response.json().catch(() => ({}))) as {
      model?: unknown;
      supports_image?: unknown;
    };
    return {
      online: true,
      provider: "qwen-bridge",
      bridge,
      model: typeof body.model === "string" ? body.model : undefined,
      supportsImage: body.supports_image === true,
    };
  } catch (error) {
    return { online: false, provider: "none", bridge, error: (error as Error).message };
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

type Reference = { bytes: Buffer; contentType: string; filename: string };

function decodeDataUrl(value: string): Reference | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(value);
  if (!match) return null;
  const contentType = match[1].toLowerCase();
  const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (bytes.length === 0) return null;
  return {
    bytes,
    contentType,
    filename: contentType.includes("png") ? "reference.png" : "reference.jpg",
  };
}

/** Turns the caller's reference (https URL or data URL) into upload bytes. */
async function loadReference(image: string): Promise<Reference> {
  const inline = decodeDataUrl(image);
  if (inline) {
    if (inline.bytes.length > MAX_IMAGE_BYTES) throw new Error("Reference image is larger than 8 MB");
    return inline;
  }
  if (!isPublicImageUrl(image)) {
    throw new Error("Reference image must be a public https URL or a base64 data URL");
  }

  const response = await fetch(image, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Reference image download failed: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0) throw new Error("Reference image is empty");
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("Reference image is larger than 8 MB");
  const contentType = sniffContentType(
    bytes,
    response.headers.get("content-type") || "image/jpeg",
  );
  return {
    bytes,
    contentType,
    filename: contentType.includes("png") ? "reference.png" : "reference.jpg",
  };
}

async function workersAiGenerate(options: {
  ai: WorkersAi;
  prompt: string;
  aspectRatio: ImageAspectRatio;
  reference: Reference | null;
}): Promise<GeneratedImage> {
  const [width, height] = workersAiSize(options.aspectRatio);
  const model = workersAiModel();

  const form = new FormData();
  form.append("prompt", options.prompt);
  if (options.reference) {
    // Copy into a plain Uint8Array: Buffer's backing store is typed as
    // ArrayBufferLike, which is not a valid BlobPart under strict lib types.
    form.append(
      "input_image_0",
      new File([new Uint8Array(options.reference.bytes)], options.reference.filename, {
        type: options.reference.contentType,
      }),
    );
  }
  form.append("width", String(width));
  form.append("height", String(height));

  // The binding needs a stream plus its content type; handing it FormData
  // directly fails with "Content-Type is required with ReadableStream inputs".
  const wrapped = new Response(form);
  const result = (await options.ai.run(model, {
    multipart: {
      body: wrapped.body,
      contentType: wrapped.headers.get("content-type"),
    },
  })) as { image?: unknown } | string | null;

  const base64 =
    typeof result === "string"
      ? result
      : result && typeof result.image === "string"
        ? result.image
        : "";
  if (!base64) throw new Error(`${model} returned no image`);

  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0) throw new Error(`${model} returned an empty image`);
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error("Generated image is larger than 8 MB");
  const contentType = sniffContentType(bytes, "image/jpeg");

  return {
    url: "",
    dataUrl: `data:${contentType};base64,${bytes.toString("base64")}`,
    contentType,
    bytes: bytes.length,
    provider: "workers-ai",
  };
}

async function bridgeGenerate(options: {
  prompt: string;
  aspectRatio: ImageAspectRatio;
  image?: string;
}): Promise<GeneratedImage> {
  const bridge = imageBridgeUrl();

  const response = await fetch(`${bridge}/v1/images/generations`, {
    method: "POST",
    headers: {
      ...bridgeHeaders(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      prompt: options.prompt,
      n: 1,
      size: aspectSize(options.aspectRatio),
      aspect_ratio: options.aspectRatio,
      response_format: "url",
      ...(options.image ? { image: options.image } : {}),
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
      provider: "qwen-bridge",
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
    provider: "qwen-bridge",
  };
}

export async function generateImage(options: {
  prompt: string;
  aspectRatio?: ImageAspectRatio;
  /**
   * Reference image (https URL or data URL). When set, the generator extends
   * this exact frame instead of inventing a new one — that is what keeps the
   * actors, costumes and title art intact while the canvas grows to 2:3.
   */
  image?: string;
}): Promise<GeneratedImage> {
  const prompt = options.prompt.trim();
  if (prompt.length < 3) throw new Error("Prompt is too short");
  const aspectRatio = options.aspectRatio ?? "2:3";

  const ai = await workersAi();
  if (ai) {
    const reference = options.image ? await loadReference(options.image) : null;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await workersAiGenerate({ ai, prompt, aspectRatio, reference });
      } catch (error) {
        // 3030 is a probabilistic safety filter, not a hard block: the same
        // prompt and image routinely pass on a second attempt. Retrying here
        // keeps a single flagged render from turning into an admin error.
        const flagged = /3030|output has been flagged/i.test((error as Error).message);
        if (flagged && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
          continue;
        }
        // A reference-less backdrop can still be drawn by the local bridge, but
        // a reference request must not silently become a different poster.
        if (!reference || !imageBridgeConfigured()) throw error;
        break;
      }
    }
  }

  return bridgeGenerate({ prompt, aspectRatio, image: options.image });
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

export type PosterStyle = "clean" | "preserve" | "standard";

/**
 * Outpaint prompt for the 2:3 card poster.
 *
 * The reference is the official 16:9 YouTube thumbnail. Two variants exist
 * because the model cannot be trusted with every element at once:
 *
 *  - "clean" keeps the big title and the logo, and deliberately drops the
 *    small presenter strip / view counter. Asking for those too is what makes
 *    the model misspell them ("RAJLAKMI NOVLE").
 *  - "preserve" asks for every original element to survive; it is the better
 *    pick when the thumbnail has a tagline or a "PART-1" lockup worth keeping.
 */
export function posterPrompt(
  item: { title: string; year?: string | number },
  style: PosterStyle = "standard",
): string {
  const year = item.year ? ` (${item.year})` : "";
  const shared =
    "No crop, no letterbox, no blurred bars, no black bars, no border, no watermark, no new text, no numbers, no extra people or limbs.";

  if (style === "clean") {
    return [
      `Extend this exact thumbnail of "${item.title}"${year} into a vertical 2:3 poster by outpainting only the top and bottom background.`,
      `Keep the movie title lettering and the studio logo exactly as they are, in the same place, with the same spelling.`,
      "Keep the cast, faces, poses and clothes unchanged.",
      "Continue the scene naturally with matching sky, trees, ground or set so the poster is full-bleed.",
      "Do not reproduce small presenter name strips, view counters or badges; leave that space as clean background.",
      shared,
    ]
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  if (style === "preserve") {
    return [
      `Extend this exact thumbnail of "${item.title}"${year} into a vertical 2:3 poster by outpainting only the top and bottom background.`,
      "Keep every original element exactly as it is: studio logo, presenter line, title lettering, badges, cast, faces, poses and clothes, with the same spelling and position.",
      "Continue the scene naturally with matching sky, trees, ground or set so the poster is full-bleed and seamless.",
      shared,
    ]
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  return [
    `Extend this exact thumbnail of "${item.title}"${year} into a vertical 2:3 movie poster.`,
    "Outpaint only the top and bottom background naturally — sky, ground, bokeh or cinematic set — so the frame is full-bleed.",
    "Keep the original actors, faces, poses, clothes, title lettering, studio logo and every text element exactly as they are, in the same position.",
    "Seamless continuation, matching grain and lighting, no visible seam.",
    "No crop, no letterbox, no blurred bars, no black bars, no border, no watermark, no extra text, no spelling changes.",
  ]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export type PosterCandidate = GeneratedImage & {
  style: PosterStyle;
  prompt: string;
};

/**
 * Generates the candidate set the admin panel shows side by side.
 *
 * Two styles are rendered because outpaint quality varies per thumbnail: the
 * "clean" pass almost never invents text, while "preserve" keeps taglines and
 * badges that the clean pass drops. Whoever applies the poster picks the better
 * of the two instead of trusting the first result.
 */
export async function generatePoster(options: {
  item: { title: string; year?: string | number };
  image: string;
  styles?: PosterStyle[];
}): Promise<PosterCandidate[]> {
  const styles = options.styles?.length ? options.styles : (["clean", "preserve"] as PosterStyle[]);
  const candidates: PosterCandidate[] = [];
  const failures: Error[] = [];

  for (const style of styles) {
    const prompt = posterPrompt(options.item, style);
    try {
      const image = await generateImage({ prompt, aspectRatio: "2:3", image: options.image });
      candidates.push({ ...image, style, prompt });
    } catch (error) {
      // One style failing (safety filter, quota hiccup) must not throw away the
      // candidate that did render; only an empty set is a real failure.
      failures.push(error as Error);
    }
  }

  if (candidates.length === 0) {
    throw failures[0] ?? new Error("No poster candidate was generated");
  }
  return candidates;
}
