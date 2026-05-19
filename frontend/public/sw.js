// JARVIS PWA Service Worker
// Cache-first for static assets, network-first for API calls

const CACHE_NAME = 'jarvis-pwa-v1';
const STATIC_CACHE = 'jarvis-static-v1';
const API_CACHE = 'jarvis-api-v1';

// Static assets to pre-cache on install (app shell)
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/icon.svg',
];

// Install: cache app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      console.log('[SW] Caching app shell');
      return cache.addAll(APP_SHELL);
    })
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== STATIC_CACHE && key !== API_CACHE)
          .map((key) => {
            console.log('[SW] Removing old cache:', key);
            return caches.delete(key);
          })
      )
    )
  );
  self.clients.claim();
});

// Fetch: routing strategy
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  // Skip blob URLs — they're memory-only and should never be cached
  // iOS PWA: caching blob URLs breaks audio playback
  if (url.protocol === 'blob:') {
    return;
  }

  // API calls: network-first
  if (url.pathname.startsWith('/ws') ||
      url.pathname.startsWith('/weather') ||
      url.pathname.startsWith('/news') ||
      url.pathname.startsWith('/api')) {
    event.respondWith(networkFirst(request, API_CACHE));
    return;
  }

  // Vite HMR: network only (dev)
  if (url.pathname.startsWith('/@') || url.pathname.includes('?t=') || url.pathname.includes('hot-update')) {
    return;
  }

  // Static assets: cache-first
  event.respondWith(cacheFirst(request, STATIC_CACHE));
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // Offline fallback for navigation
    if (request.mode === 'navigate') {
      const fallback = await cache.match('/index.html');
      if (fallback) return fallback;
    }
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}