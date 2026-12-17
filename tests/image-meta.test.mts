import assert from "node:assert/strict";
import test from "node:test";
import { imageMimeType, readImageDimensions } from "../lib/image-meta.ts";

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

function jpegHeader(width: number, height: number): Uint8Array {
  // SOI + SOF0: marker, segment length 17, precision, height, width, 3 components.
  const bytes = new Uint8Array(21);
  bytes.set([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08], 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(7, height);
  view.setUint16(9, width);
  bytes[11] = 0x03;
  return bytes;
}

function webpVp8xHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(30);
  bytes.set(Buffer.from("RIFF"), 0);
  bytes.set(Buffer.from("WEBP"), 8);
  bytes.set(Buffer.from("VP8X"), 12);
  new DataView(bytes.buffer).setUint32(16, 10, true);
  const w = width - 1;
  const h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return bytes;
}

function gifHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(13);
  bytes.set(Buffer.from("GIF89a"), 0);
  const view = new DataView(bytes.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return bytes;
}

test("readImageDimensions reads PNG, JPEG, WebP-VP8X and GIF dimensions", () => {
  assert.deepEqual(readImageDimensions(pngHeader(1536, 2752)), {
    width: 1536,
    height: 2752,
    format: "png",
  });
  assert.deepEqual(readImageDimensions(jpegHeader(500, 750)), {
    width: 500,
    height: 750,
    format: "jpeg",
  });
  assert.deepEqual(readImageDimensions(webpVp8xHeader(1080, 1920)), {
    width: 1080,
    height: 1920,
    format: "webp",
  });
  assert.deepEqual(readImageDimensions(gifHeader(480, 854)), {
    width: 480,
    height: 854,
    format: "gif",
  });
});

test("readImageDimensions rejects garbage and truncated headers", () => {
  assert.equal(readImageDimensions(new Uint8Array(0)), null);
  assert.equal(readImageDimensions(new Uint8Array(20)), null);
  assert.equal(readImageDimensions(Buffer.from("not an image at all")), null);
  assert.equal(readImageDimensions(pngHeader(0, 100)), null);
  const truncatedPng = pngHeader(100, 200).slice(0, 20);
  assert.equal(readImageDimensions(truncatedPng), null);
  const badJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0]);
  assert.equal(readImageDimensions(badJpeg), null);
});

test("imageMimeType maps formats for data URLs", () => {
  assert.equal(imageMimeType("png"), "image/png");
  assert.equal(imageMimeType("jpeg"), "image/jpeg");
  assert.equal(imageMimeType("webp"), "image/webp");
  assert.equal(imageMimeType("gif"), "image/gif");
});
