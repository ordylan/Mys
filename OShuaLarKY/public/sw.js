const STATIC_CACHE = 'OShuaLarKY-20261225-2';
const QUESTION_CACHE = 'OShuaLarKYT-20261104-1';

function isApiRequest(url) {
  const scopePath = new URL(self.registration.scope).pathname.replace(/\/$/, '');
  return url.pathname === '/api'
    || url.pathname.startsWith('/api/')
    || url.pathname === `${scopePath}/api`
    || url.pathname.startsWith(`${scopePath}/api/`);
}

function shouldCacheStatic(request) {
  return request.mode === 'navigate' || Boolean(request.destination);
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok || response.type === 'opaque') {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const fallback = await cache.match(request);
    if (fallback) return fallback;
    throw error;
  }
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(cache => cache.add(new Request(self.registration.scope, { cache: 'reload' })))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('OShuaLarKY-') && key !== STATIC_CACHE)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (isApiRequest(url)) return;

  //if (url.hostname === 'temp.ordylan.com') {
  //  event.respondWith(cacheFirst(request, QUESTION_CACHE));
  //  return;
  //}

  if (url.origin === self.location.origin && shouldCacheStatic(request)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
  }
});
