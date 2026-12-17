// Browser-side image preparation for AdminAssistant screenshots.
//
// Images are downscaled and re-encoded before upload so a 4K screenshot stays
// under the 3 MB server limit. Uploaded data URLs live only in browser memory;
// GitHub chat storage keeps just metadata + the vision description.

import type { ImageAttachment } from "@/lib/admin-assistant/types";

export const ALLOWED_ATTACHMENT_MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
export const MAX_LOCAL_ATTACHMENTS = 2;
const MAX_DIMENSION = 1600;
const MAX_BYTES = 3 * 1024 * 1024;
const REENCODE_OVER_BYTES = 2_700_000;

export type LocalAttachment = ImageAttachment & { dataUrl: string };

function randomSuffix(): string {
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    return Array.from(crypto.getRandomValues(new Uint8Array(3)))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  return Math.random().toString(36).slice(2, 8);
}

export function dataUrlBytes(dataUrl: string): number {
  const index = dataUrl.indexOf(",");
  if (index < 0) return 0;
  const base64 = dataUrl.slice(index + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not decode that image."));
    image.src = src;
  });
}

function extensionFor(mime: string): string {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  return "png";
}

function baseName(name: string): string {
  const trimmed = name.trim().replace(/\.[a-z0-9]{1,5}$/i, "");
  return (trimmed || "screenshot").slice(0, 60);
}

function encodeCanvas(
  image: HTMLImageElement,
  maxDimension: number,
  mime: "image/jpeg" | "image/png",
  quality: number,
): { dataUrl: string; width: number; height: number } {
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable in this browser.");
  if (mime === "image/jpeg") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
  }
  context.drawImage(image, 0, 0, width, height);
  return { dataUrl: canvas.toDataURL(mime, quality), width, height };
}

export async function prepareImageAttachment(file: File, index: number): Promise<LocalAttachment> {
  const declaredMime = (file.type || "").toLowerCase();
  if (!(ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(declaredMime)) {
    throw new Error("Only PNG, JPEG or WebP images are supported.");
  }

  const original = await readAsDataUrl(file);
  if (!original.startsWith(`data:${declaredMime};base64,`)) {
    throw new Error("That file does not look like a valid image.");
  }
  const image = await loadImage(original);
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) {
    throw new Error("Image has no readable dimensions.");
  }

  const originalBytes = dataUrlBytes(original);
  let dataUrl = original;
  let mime: string = declaredMime;
  let width = sourceWidth;
  let height = sourceHeight;

  const needsReencode =
    Math.max(sourceWidth, sourceHeight) > MAX_DIMENSION || originalBytes > REENCODE_OVER_BYTES;
  if (needsReencode) {
    // JPEG keeps screenshots comfortably small; text stays legible at 0.9.
    let encoded = encodeCanvas(image, MAX_DIMENSION, "image/jpeg", 0.9);
    if (dataUrlBytes(encoded.dataUrl) > REENCODE_OVER_BYTES) {
      encoded = encodeCanvas(image, 1280, "image/jpeg", 0.78);
    }
    dataUrl = encoded.dataUrl;
    mime = "image/jpeg";
    width = encoded.width;
    height = encoded.height;
  }

  const bytes = dataUrlBytes(dataUrl);
  if (bytes > MAX_BYTES) {
    throw new Error("Image is larger than 3 MB even after compression.");
  }

  const safeName = `${baseName(file.name || `screenshot-${index + 1}`)}.${extensionFor(mime)}`;
  return {
    id: `att_${Date.now().toString(36)}_${index}_${randomSuffix()}`,
    kind: "image",
    name: safeName,
    mime: mime as ImageAttachment["mime"],
    width,
    height,
    bytes,
    dataUrl,
  };
}

/** Strip the browser-only data URL before sending chats to the server. */
export function attachmentsForSync(
  attachments: ImageAttachment[] | undefined,
): ImageAttachment[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.map((attachment) => {
    const { dataUrl: _dataUrl, ...rest } = attachment;
    void _dataUrl;
    return rest;
  });
}
