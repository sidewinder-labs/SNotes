/**
 * FlowNotes - Service Worker
 * Handles offline caching of static assets to support local standalone PWA installations.
 */

const CACHE_NAME = 'flownotes-v1';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './logo.svg',
  './manifest.json'
];

// Cache all core assets during installation
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[Service Worker] Pre-caching static assets');
      return cache.addAll(ASSETS);
    }).then(() => self.skipWaiting())
  );
});

// Clean up old caches on activation
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache !== CACHE_NAME) {
            console.log('[Service Worker] Deleting old cache:', cache);
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Cache-first fallback to network strategy for cached resources
self.addEventListener('fetch', (event) => {
  // Only handle HTTP/S requests (skips chrome-extension:// etc.)
  if (!event.request.url.startsWith(self.location.origin)) {
    return;
  }
  
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }
      
      return fetch(event.request).then((response) => {
        // Return valid response or clone it to store dynamically if needed
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }
        
        // Cache resources loaded dynamically
        const responseToCache = response.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseToCache);
        });
        
        return response;
      });
    }).catch(() => {
      // Fallback offline experience if both cache and network fail
      return caches.match('./index.html');
    })
  );
});
