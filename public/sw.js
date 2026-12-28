/* TOTT service worker.
 *
 * Its job is to make the site a real installable PWA (Chrome only offers the
 * install prompt when a service worker with a fetch handler controls the page)
 * and to keep the shell loading fast on repeat visits.
 *
 * Deliberately conservative:
 *  - navigations always go to the network (no stale HTML/RSC),
 *  - only same-origin static assets are cached (cache-first),
 *  - everything else is left untouched.
 */
const STATIC_CACHE = "tott-static-v1";
const ASSET_PATTERN = /\/_next\/static\/|\.(?:png|jpe?g|webp|avif|svg|ico|gif|woff2?)$/i;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== STATIC_CACHE).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") return;
  if (!ASSET_PATTERN.test(url.pathname)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      } catch (error) {
        if (cached) return cached;
        throw error;
      }
    })(),
  );
});
