/*
 * A New Chapter Tracker
 * Copyright (c) 2026 Jessica A. Miller. All rights reserved.
 * Title: New Chapter GLP-1 Tracker™ Service Worker. Author: Jessica A. Miller.
 * Description: Service worker for the New Chapter GLP-1 Tracker™: precaches the app
 * shell, serves app shell files network-first with a cache fallback, keeps version.json
 * uncached as the staleness signal, and runtime-caches static assets on first view.
 * Keywords: New Chapter GLP-1 Tracker, GLP-1 tracker, service worker, offline app, Jessica A. Miller
 * https://millerwebcare.com/tracker/
 *
 * Freshness strategy (S16/S17/S18/S19):
 * - The page requests styles.css?v=000-features and app.js?v=000-features, so the precache
 *   lists those exact versioned URLs; a bare "./app.js" would never match.
 * - App shell files (HTML, JS, CSS) are network-first with a cache fallback,
 *   so an installed app picks up new code instead of serving old code forever.
 * - Truly static files (icons, manifest) are cache-first.
 * - version.json is never cached: it is the staleness signal the app
 *   checks on every load, so a newer version cannot hide behind a cache.
 * - Only successful same-origin responses are cached, and the index.html
 *   fallback is for page navigations only, never for JS/CSS.
 * - Install adds assets one by one, so one failed asset cannot block the update.
 * - v025: Help videos are not precached. A video streams on tap and
 *   may runtime-cache after a watch; posters and captions stay
 *   precached, so Help renders at once and the install stays small.
 * - Nothing here touches localStorage: a service worker update can never
 *   wipe saved entries (S20).
 * - v150: the page also calls registration.update() on every load and
 *   shows an update notice when a new worker takes over, so a new version
 *   reaches the installed app instead of waiting on the browser's own
 *   update schedule.
 * - v152: Update now unregisters the old worker before reloading, so a
 *   phone stuck on a stale cache-first copy actually gets fresh files.
 * - v154: that unregister is gone. The new worker already skips waiting
 *   and claims the page on install, so by the time the update card shows
 *   the new worker is controlling the page and a plain reload serves the
 *   new files (network-first). Unregistering threw the new worker away
 *   and fell back to the browser cache, which served the old copy again,
 *   so Update now flickered and never landed. Update now now only asks
 *   a waiting worker to take over, then reloads; it never unregisters.
 */

const CACHE_NAME = "new-chapter-tracker-v000-features-051";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=000-features",
  "./app.js?v=000-features",
  "./support-agent.js?v=000-features",
  "./assets/js/html5-qrcode.min.js",
  "./assets/js/zxing-browser.min.js",
  "./assets/js/jspdf.umd.min.js",
  "./manifest.json",
  "./assets/fonts/inter-latin.woff2",
  "./icons/lotus-icon-192.png",
  "./icons/lotus-icon-512.png",
  "./icons/lotus-touch-icon.png",
  "./icons/favicon.ico",
  "./icons/favicon-32.png",
  "./icons/lotus-gold-only-transparent.png",
  "./assets/videos/shots.vtt",
  "./assets/videos/shots-poster.jpg",
  "./assets/videos/weight.vtt",
  "./assets/videos/weight-poster.jpg",
  "./assets/videos/journal.vtt",
  "./assets/videos/journal-poster.jpg",
  "./assets/videos/companion.vtt",
  "./assets/videos/companion-poster.jpg",
  "./assets/videos/side-effects.vtt",
  "./assets/videos/side-effects-poster.jpg",
  "./assets/videos/fitness.vtt",
  "./assets/videos/fitness-poster.jpg",
  "./assets/videos/progress.vtt",
  "./assets/videos/progress-poster.jpg",
  "./assets/videos/maintenance.vtt",
  "./assets/videos/maintenance-poster.jpg",
  "./assets/videos/maintenance-holding-steady.vtt",
  "./assets/videos/maintenance-holding-steady-poster.jpg",
  "./assets/videos/reporting-a-companion-reply.vtt",
  "./assets/videos/reporting-a-companion-reply-poster.jpg",
  "./assets/videos/seasons.vtt",
  "./assets/videos/seasons-poster.jpg",
  "./assets/videos/backup-restore.vtt",
  "./assets/videos/backup-restore-poster.jpg",
];

/* App shell: always try the network first so updates reach the user. */
function isAppShell(url) {
  return url.pathname.endsWith("/index.html")
    || url.pathname.endsWith("/")
    || url.pathname.endsWith("app.js")
    || url.pathname.endsWith("styles.css");
}

function cacheable(response, url) {
  return response && response.ok && new URL(response.url).origin === url.origin;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(ASSETS.map((asset) => cache.add(asset).catch(() => {
        /* One failed asset must not block the whole update (S19). */
      })))
    ).then(() => self.skipWaiting())
  );
});

/* v154: Update now can ask a waiting worker to take over. The install
   handler already skips waiting, so this is only the belt-and-braces
   path for a worker that installed before this change. */
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    // Only this app's own caches: caches.keys() is origin-wide, and
    // deleting every other cache could wipe another app's offline copy.
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME && k.indexOf("new-chapter-tracker-") === 0).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

/* A stalled network must not hang a page load (v153): if the network
   has not answered in 8 seconds, the request aborts and the handler's
   catch serves the cached copy instead. */
function fetchWithTimeout(request, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch {} }, ms);
  return fetch(request, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // version.json is the staleness signal: it must always come from the
  // network and never be cached, or the app could keep reporting that
  // it is current while a newer version is live.
  if (url.pathname.endsWith("/version.json")) {
    event.respondWith(fetch(event.request));
    return;
  }
  if (isAppShell(url) || event.request.mode === "navigate") {
    // Network-first: fresh code when online, cached copy when offline.
    event.respondWith(
      fetchWithTimeout(event.request, 8000).then((response) => {
        if (cacheable(response, url)) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      }).catch(() =>
        caches.match(event.request).then((cached) => {
          if (cached) return cached;
          // HTML fallback for page navigations only, never for JS/CSS (S18).
          if (event.request.mode === "navigate") return caches.match("./index.html");
          throw new Error("offline");
        })
      )
    );
    return;
  }

  // Static assets: cache-first.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (cacheable(response, url)) {
          const copy = response.clone();
          // A ranged media response cannot be stored; the catch keeps
          // that from surfacing as an error. The response itself
          // returns either way, so a streamed video plays the same.
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {});
        }
        return response;
      });
    })
  );
});
