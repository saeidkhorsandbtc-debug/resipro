const CACHE_NAME = 'resipro-v20-cache';

function fetchWithTimeoutSw(request, timeoutMs = 4000) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(request, { cache: 'no-store', signal: controller.signal })
    .finally(() => clearTimeout(timerId));
}
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/boot.js',
  '/fonts.css',
  '/assets/fonts/vazirmatn-arabic.woff2',
  '/assets/fonts/vazirmatn-latin.woff2',
  '/assets/fonts/vazirmatn-latin-ext.woff2',
  '/assets/fonts/ibm-plex-mono-500-latin.woff2',
  '/assets/fonts/ibm-plex-mono-600-latin.woff2',
  '/assets/fonts/ibm-plex-mono-700-latin.woff2',
  '/assets/fonts/material-symbols-rounded.woff2',
  '/styles.css?v=5.2',
  '/icons.js?v=5.0',
  '/syllabus-engine.js?v=4.9',
  '/question-importer.js?v=4.9',
  '/medical-3d.mjs?v=4.9',
  '/vendor/three/three.module.js',
  '/vendor/three/three.core.js',
  '/app.js?v=5.0',
  '/features.js?v=5.0',
  '/mnemonic.js?v=5.2',
  '/assets/syllabus/syllabus_cycle54.json',
  '/manifest.json',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/assets/visuals/lineart-hero.jpg',
  '/assets/visuals/lineart-mindmap.jpg',
  '/assets/visuals/lineart-capsule.jpg',
  '/assets/visuals/lineart-stages.jpg',
  '/assets/visuals/lineart-assistant.jpg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const results = await Promise.allSettled(
        STATIC_ASSETS.map(async (asset) => {
          const res = await fetch(asset, { cache: 'reload' });
          if (!res || !res.ok) {
            throw new Error(`HTTP ${res ? res.status : 'NO_RESPONSE'} for ${asset}`);
          }
          await cache.put(asset, res);
        })
      );
      results.forEach((r, idx) => {
        if (r.status === 'rejected') {
          console.warn('[sw] precache failed:', STATIC_ASSETS[idx], r.reason?.message || r.reason);
        }
      });
    })
  );
  // Do NOT call skipWaiting() unconditionally: wait for explicit user-triggered SKIP_WAITING message
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Same-origin API requests: Network-only with clean offline 503 fallback (never cached)
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(req).catch(() =>
        new Response(JSON.stringify({ error: 'اتصال اینترنت برقرار نیست.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        })
      )
    );
    return;
  }

  // Same-origin HTML/JS/CSS/MJS/JSON app shell: Network-First so new versions appear immediately
  if (
    url.origin === self.location.origin &&
    (req.mode === 'navigate' ||
      url.pathname === '/' ||
      /\.(html|js|mjs|css|json)$/i.test(url.pathname))
  ) {
    event.respondWith(
      fetchWithTimeoutSw(req, 4000)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          if (cached) return cached;
          // Only fall back to index.html for document navigations — never for JS/CSS/JSON requests
          if (req.mode === 'navigate' || url.pathname === '/') {
            const shell = await caches.match('/index.html');
            if (shell) return shell;
          }
          return new Response('Offline', {
            status: 503,
            statusText: 'Service Unavailable',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
    );
    return;
  }

  // Same-origin static media (fonts, icons, illustrations): Stale-While-Revalidate
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached || Response.error());
      return cached || fetchPromise;
    })
  );
});
