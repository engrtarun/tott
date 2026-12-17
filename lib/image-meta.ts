// Pure image header reader used by the poster verification pipeline.
//
// Only dimensions + format are needed (to enforce 9:16 posters before an image
// is accepted or generated). No runtime imports, so `node --test` can load
// this module directly on the server and in tests.

export type ImageFormat = "png" | "jpeg" | "webp" | "gif";

export type ImageDimensions = {
  width: number;
  height: number;
  format: ImageFormat;
};

function positive(width: number, height: number): boolean {
  return Number.isFinite(width) && height > 0 && width > 0;
}

function readPng(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 24) return null;
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) return null;
  }
  // Bytes 8-11 are the IHDR chunk length, 12-15 the "IHDR" type.
  if (!(bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return positive(width, height) ? { width, height, format: "png" } : null;
}

function readJpeg(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = bytes[offset + 1];
    // Markers may be preceded by any number of 0xFF fill bytes.
    while (marker === 0xff && offset + 2 < bytes.length) {
      offset += 1;
      marker = bytes[offset + 1];
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    // End of image or start of scan: no SOF marker will follow.
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 4 > bytes.length) break;
    const segmentLength = view.getUint16(offset + 2);
    if (segmentLength < 2) break;
    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isSof) {
      if (offset + 8 >= bytes.length) return null;
      const height = view.getUint16(offset + 5);
      const width = view.getUint16(offset + 7);
      return positive(width, height) ? { width, height, format: "jpeg" } : null;
    }
    offset += 2 + segmentLength;
  }
  return null;
}

function readWebp(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 30) return null;
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== "RIFF" || webp !== "WEBP") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const fourcc = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
    const size = view.getUint32(offset + 4, true);
    const data = offset + 8;
    if (fourcc === "VP8X" && data + 10 <= bytes.length) {
      const width = 1 + (bytes[data + 4] | (bytes[data + 5] << 8) | (bytes[data + 6] << 16));
      const height = 1 + (bytes[data + 7] | (bytes[data + 8] << 8) | (bytes[data + 9] << 16));
      return positive(width, height) ? { width, height, format: "webp" } : null;
    }
    if (fourcc === "VP8 " && data + 10 <= bytes.length) {
      // Lossy bitstream: 3-byte frame tag, then 9D 01 2A, then 14-bit sizes.
      if (bytes[data + 3] === 0x9d && bytes[data + 4] === 0x01 && bytes[data + 5] === 0x2a) {
        const width = view.getUint16(data + 6, true) & 0x3fff;
        const height = view.getUint16(data + 8, true) & 0x3fff;
        return positive(width, height) ? { width, height, format: "webp" } : null;
      }
    }
    if (fourcc === "VP8L" && data + 5 <= bytes.length) {
      // Lossless bitstream: 0x2F signature, then 14-bit width-1/height-1.
      if (bytes[data] === 0x2f) {
        const bits =
          bytes[data + 1] |
          (bytes[data + 2] << 8) |
          (bytes[data + 3] << 16) |
          (bytes[data + 4] << 24);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >>> 14) & 0x3fff) + 1;
        return positive(width, height) ? { width, height, format: "webp" } : null;
      }
    }
    if (size > bytes.length) break;
    const padded = size + (size % 2);
    if (padded <= 0) break;
    offset = data + padded;
  }
  return null;
}

function readGif(bytes: Uint8Array): ImageDimensions | null {
  if (bytes.length < 10) return null;
  const header = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
  if (header !== "GIF87a" && header !== "GIF89a") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  return positive(width, height) ? { width, height, format: "gif" } : null;
}

export function readImageDimensions(input: Uint8Array | ArrayBuffer): ImageDimensions | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 10) return null;
  return readPng(bytes) ?? readJpeg(bytes) ?? readWebp(bytes) ?? readGif(bytes);
}

export function imageMimeType(format: ImageFormat): string {
  if (format === "png") return "image/png";
  if (format === "webp") return "image/webp";
  if (format === "gif") return "image/gif";
  return "image/jpeg";
}
