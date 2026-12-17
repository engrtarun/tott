// Pure image-attachment validation (no runtime imports).
//
// The client compresses and resizes screenshots before upload; the server
// still re-checks mime, magic bytes, decoded size and count so a crafted
// payload cannot slip an SVG or a huge blob into the vision request.

import { createHash } from "node:crypto";
import type { ImageAttachment } from "./types.ts";

export const MAX_ATTACHMENTS = 2;
export const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
export const MAX_ATTACHMENT_DATA_URL_CHARS = Math.ceil((MAX_ATTACHMENT_BYTES * 4) / 3) + 200;

const MIME_BY_EXT: Record<string, "image/jpeg" | "image/png" | "image/webp"> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

function sniffMime(bytes: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export type ValidatedImage = ImageAttachment & { dataUrl: string };

/** Validate one `data:image/(jpeg|png|webp);base64,...` attachment. */
export function validateImageAttachment(raw: unknown, index = 0): ValidatedImage {
  if (!raw || typeof raw !== "object") throw new Error("Attachment must be an object");
  const record = raw as Record<string, unknown>;
  const dataUrl = typeof record.dataUrl === "string" ? record.dataUrl.trim() : "";
  if (!dataUrl) throw new Error("Attachment is missing image data");
  if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_CHARS) {
    throw new Error("Image is larger than 3 MB after compression");
  }
  if (/^data:image\/svg/i.test(dataUrl)) throw new Error("SVG images are not accepted");

  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match) throw new Error("Only base64 JPEG, PNG or WebP images are accepted");
  const declared = match[1].toLowerCase().replace("image/jpg", "image/jpeg");
  let bytes: Buffer;
  try {
    bytes = Buffer.from(match[2], "base64");
  } catch {
    throw new Error("Invalid base64 image data");
  }
  if (bytes.length === 0) throw new Error("Image is empty");
  if (bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new Error("Image is larger than 3 MB after compression");
  }
  const sniffed = sniffMime(bytes);
  if (!sniffed) throw new Error("File content is not a JPEG, PNG or WebP image");
  if (sniffed !== declared) throw new Error("Image content does not match its declared MIME type");

  const rawName = typeof record.name === "string" ? record.name.trim().slice(0, 80) : "";
  const ext = sniffed === "image/png" ? "png" : sniffed === "image/webp" ? "webp" : "jpg";
  const name = rawName || `screenshot-${index + 1}.${ext}`;
  const width =
    typeof record.width === "number" && Number.isFinite(record.width) && record.width > 0
      ? Math.round(record.width)
      : undefined;
  const height =
    typeof record.height === "number" && Number.isFinite(record.height) && record.height > 0
      ? Math.round(record.height)
      : undefined;

  return {
    id: typeof record.id === "string" && record.id ? record.id.slice(0, 60) : `att_${index + 1}`,
    kind: "image",
    name,
    mime: sniffed,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    dataUrl: `data:${sniffed};base64,${bytes.toString("base64")}`,
  };
}

export function validateAttachments(raw: unknown): ValidatedImage[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  if (raw.length > MAX_ATTACHMENTS) {
    throw new Error(`At most ${MAX_ATTACHMENTS} images can be attached per message`);
  }
  return raw.map((entry, index) => validateImageAttachment(entry, index));
}

/** Strip raw image bytes before a message is saved/exported. */
export function attachmentForStorage(attachment: ImageAttachment): ImageAttachment {
  const { dataUrl: _omit, ...rest } = attachment;
  void _omit;
  return {
    ...rest,
    description: attachment.description?.slice(0, 4000),
    extractedText: attachment.extractedText?.slice(0, 4000),
  };
}

export function attachmentExtension(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return MIME_BY_EXT[ext] ? ext : "png";
}
