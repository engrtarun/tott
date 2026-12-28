"use client";

// Trailers live in the GitHub repo (up to 75 MB each) and are too large for
// Cloudflare's 25 MB asset limit. Download once, keep the Blob in IndexedDB,
// and hand the <video> element a local object URL. Later visits are instant
// and work even if GitHub is temporarily unreachable.

// Legacy: the hero carousel now embeds YouTube directly (data/hero-trailers.json).
// This helper is kept for a possible self-hosted MP4 fallback.

const DB_NAME = "tott-trailers";
const STORE_NAME = "trailers";
const DB_VERSION = 1;
const RAW_BASE =
  "https://raw.githubusercontent.com/engrtarun/tott/main/public/trailers";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readCached(fileName: string): Promise<Blob | undefined> {
  const db = await openDb();
  try {
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, "readonly")
        .objectStore(STORE_NAME)
        .get(fileName);
      request.onsuccess = () => resolve(request.result as Blob | undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function writeCached(fileName: string, blob: Blob): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(blob, fileName);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/**
 * Returns a blob: URL for a trailer, caching the download in IndexedDB.
 * Falls back to the raw GitHub URL if IndexedDB is unavailable (private mode).
 */
export async function ensureTrailerSrc(fileName: string): Promise<string> {
  const remoteUrl = `${RAW_BASE}/${encodeURIComponent(fileName)}`;
  try {
    let blob = await readCached(fileName);
    if (!blob) {
      const response = await fetch(remoteUrl);
      if (!response.ok) throw new Error(`Trailer download failed: ${response.status}`);
      blob = await response.blob();
      await writeCached(fileName, blob);
    }
    return URL.createObjectURL(blob);
  } catch (error) {
    console.warn("IndexedDB trailer cache unavailable, streaming from GitHub:", error);
    return remoteUrl;
  }
}
