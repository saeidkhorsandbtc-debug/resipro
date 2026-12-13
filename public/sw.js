const CACHE_NAME = 'resipro-v17-cache';
const STATIC_ASSETS = [
  '/',
  '/index.html',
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
  '/assets/aistudio/syllabus_cycle54_58ed0ca4.json',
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
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // API requests: Network-first with clean offline fallback
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(req).catch(() =>
        new Response(JSON.stringify({ error: 'اتصال اینترنت برقرار نیست.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        })
      )
    );
    return;
  }

  // Same-origin HTML/JS/CSS/JSON app shell: Network-First so new versions ALWAYS appear immediately
  if (
    url.origin === self.location.origin &&
    (req.mode === 'navigate' ||
      url.pathname === '/' ||
      /\.(html|js|css|json)$/i.test(url.pathname))
  ) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('/index.html')))
    );
    return;
  }

  // Fonts, icons, illustrations: Stale-While-Revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && (url.origin === self.location.origin || url.hostname.includes('fonts.'))) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
