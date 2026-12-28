/**
 * Persistent "this device already installed TOTT" flag, kept in IndexedDB.
 *
 * Why IndexedDB and not just `display-mode: standalone`: once the app is
 * installed, people often keep using the site in a normal browser tab, where
 * `display-mode` is `browser` and `beforeinstallprompt` never fires again —
 * so a stateless check keeps showing the Install button forever.
 *
 * The flag is written when the app is installed (accepted prompt, `appinstalled`
 * event, or launched from the home-screen shortcut with `?source=pwa`) and read
 * back on every visit, so the button disappears for good on that device.
 */
const DB_NAME = 'tott-pwa';
const DB_VERSION = 1;
const STORE = 'flags';
const INSTALLED_KEY = 'installed';

let installed = false;
let hydrated = false;
let hydrating: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
    // Private modes can hang the request; never let it block the button.
    setTimeout(() => resolve(null), 2000);
  });
}

async function readFlag(): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(INSTALLED_KEY);
      request.onsuccess = () => resolve(Boolean(request.result?.installed));
      request.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/** Subscribe to flag changes; the first subscriber also hydrates from IndexedDB. */
export function subscribeInstalled(listener: () => void): () => void {
  listeners.add(listener);
  if (!hydrated && !hydrating) {
    hydrating = readFlag()
      .then((value) => {
        hydrated = true;
        if (value && !installed) {
          installed = true;
          emit();
        }
      })
      .catch(() => {
        hydrated = true;
      });
  }
  return () => listeners.delete(listener);
}

export function getInstalledSnapshot(): boolean {
  return installed;
}

export function getServerInstalledSnapshot(): boolean {
  return false;
}

/** Record that the app is installed, now and on every future visit. */
export async function markInstalled(): Promise<void> {
  const wasInstalled = installed;
  installed = true;
  hydrated = true;
  if (!wasInstalled) emit();

  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ installed: true, at: Date.now() }, INSTALLED_KEY);
  } catch {
    // IndexedDB is unavailable (private mode / quota) — the in-memory flag
    // still hides the button for this session.
  }
}
