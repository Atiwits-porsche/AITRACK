/* Offline support: network-first for app files, falling back to cache. */
const CACHE = 'aitrack-v10';
const ASSETS = ['./', 'index.html', 'css/style.css', 'js/config.js', 'js/utils.js', 'js/store.js', 'js/cloud.js', 'js/charts.js', 'js/app.js', 'icon.svg', 'manifest.webmanifest'];

self.addEventListener('install', (e) => {
  // 'reload' skips the browser's HTTP cache (GitHub Pages lets it keep files for 10 minutes),
  // so a new version never gets cached together with old files.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@';

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // The pinned Supabase library never changes: serve it cache-first so the app starts offline.
  if (e.request.url.startsWith(LIB)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    })));
    return;
  }
  // Never cache API / auth calls or other origins.
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // 'no-cache' asks the server whether the file changed (cheap with ETags) instead of trusting the HTTP cache.
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});
