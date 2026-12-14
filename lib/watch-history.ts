// Client-side watch history in IndexedDB. Same no-dependency pattern as
// lib/trailer-store.ts: one object store keyed by the page id (movie or hero
// item), written from the player every few seconds so a reload can resume and
// the homepage can personalise rails from what the viewer actually watches.

export type WatchRecord = {
  /** Page id (static movie id, DB ObjectId, or hero item id). */
  id: string;
  /** YouTube id currently being watched. */
  videoId: string;
  title: string;
  poster: string;
  /** Position in seconds. */
  position: number;
  /** Duration in seconds (0 while unknown). */
  duration: number;
  mode: 'movie' | 'trailer';
  /** Catalog tags for taste matching. */
  tags: string[];
  /** Epoch ms of the last update. */
  updatedAt: number;
};

const DB_NAME = 'tott-watch';
const DB_VERSION = 1;
const STORE = 'progress';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('IndexedDB open failed'));
    };
  });

  return dbPromise;
}

function run<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = fn(tx.objectStore(STORE));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      }),
  );
}

export async function saveProgress(record: WatchRecord): Promise<void> {
  try {
    await run('readwrite', (store) => store.put(record));
  } catch (error) {
    console.warn('Watch history save failed:', error);
  }
}

export async function getProgress(id: string): Promise<WatchRecord | undefined> {
  try {
    return await run<WatchRecord>('readonly', (store) => store.get(id));
  } catch {
    return undefined;
  }
}

export async function removeProgress(id: string): Promise<void> {
  try {
    await run('readwrite', (store) => store.delete(id));
  } catch {
    // History is best-effort; losing a delete is harmless.
  }
}

export async function getAllProgress(): Promise<WatchRecord[]> {
  try {
    const all = await run<WatchRecord[]>('readonly', (store) => store.getAll());
    return (all ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

/** True when a record still has meaningful time left to resume. */
export function isResumable(record: WatchRecord): boolean {
  if (record.mode !== 'movie') return false;
  if (record.duration > 0) {
    const ratio = record.position / record.duration;
    if (ratio < 0.05 || ratio > 0.92) return false;
  }
  return record.position > 30;
}

/** Psychology helpers: recency-decayed, completion-weighted taste profile. */
export function tasteProfile(history: WatchRecord[]): Map<string, number> {
  const weights = new Map<string, number>();
  const now = Date.now();
  const halfLifeDays = 21;

  for (const record of history) {
    const ageDays = Math.max(0, (now - record.updatedAt) / 86_400_000);
    const recency = Math.pow(0.5, ageDays / halfLifeDays);
    const completion =
      record.duration > 0
        ? Math.min(1, Math.max(0.15, record.position / record.duration))
        : 0.5;
    const repeatBoost = 1 + Math.log2(1 + completion); // watched harder = matters more
    const score = recency * completion * repeatBoost;

    for (const tag of record.tags) {
      const key = tag.trim();
      if (!key) continue;
      weights.set(key, (weights.get(key) ?? 0) + score);
    }
  }

  return weights;
}
