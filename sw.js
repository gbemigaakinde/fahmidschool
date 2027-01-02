/**
 * FAHMID NURSERY & PRIMARY SCHOOL
 * Service Worker - Production PWA
 *
 * @version 2.2.0
 * @date 2026-11-29
 *
 * 2.2.0: code files (HTML, JS, CSS, JSON) are now fetched network-first, so a
 * computer can never run new pages against old cached scripts or styles.
 * Only images, fonts and the versioned vendor/ libraries are served cache-first.
 */

'use strict';

const CACHE_VERSION = 'fahmid-pwa-v2.45.0';
const CACHE_NAME = `${CACHE_VERSION}`;
const MAX_CACHE_AGE = 30 * 24 * 60 * 60 * 1000; // 30 days

// Critical assets to cache immediately
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/login',
  '/offline.html',
  '/manifest.json',
  '/styles.css',
  '/script.js',
  '/firebase-init.js',
  '/IMG_4628.jpeg',
  // Sign-in photographs and crest, so those screens paint from the cache
  '/IMG_4629.webp',
  '/images/pupils/IMG_4612-960.webp',
  '/images/programs/IMG_4639-960.webp',
  '/images/pupils/IMG_4611-960.webp',
  '/images/pupils/IMG_4620-960.webp',
  '/images/pupils/IMG_4615-960.webp',
  '/images/pupils/IMG_4622-960.webp',
  '/pwa-install.js',
  // Scripts the precached pages need
  '/browser-check.js',
  '/js/pages/sw-register.js',
  '/js/actions.js',
  '/js/api.js',
  '/js/pages/login.js',
  '/js/passkeys.js',
  '/js/pages/fonts-public.js',
  '/js/pages/offline.js',
  '/js/modern-probe.min.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/badge-96.png'
];

// Runtime cache for portal pages
const RUNTIME_CACHE_URLS = [
  '/portal.html',
  '/about.html',
  '/academics.html',
  '/admissions.html',
  '/school-life.html',
  '/gallery.html',
  '/news.html',
  '/contact.html'
];

// External domains to bypass
const EXTERNAL_DOMAINS = [
  'firebasestorage.googleapis.com',
  'firebaseapp.com',
  'googleapis.com',
  'gstatic.com',
  'cdnjs.cloudflare.com',
  'unpkg.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

/**
 * Install Event - Cache critical assets
 */
self.addEventListener('install', event => {
  
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        return Promise.all(PRECACHE_ASSETS.map(url =>
          cache.add(new Request(url, {cache: 'reload'})).catch(error => {
            console.warn('[SW] Could not precache', url, error);
          })
        ));
      })
      .then(() => {
        return self.skipWaiting();
      })
      .catch(error => {
        console.error('[SW] Precache failed:', error);
      })
  );
});

/**
 * Activate Event - Clean old caches
 */
self.addEventListener('activate', event => {
  console.log('[SW] Activating version:', CACHE_VERSION);
  
  event.waitUntil(
    Promise.all([
      // Clean old caches
      caches.keys().then(cacheNames => {
        return Promise.all(
          cacheNames.map(cacheName => {
            if (cacheName !== CACHE_NAME) {
              return caches.delete(cacheName);
            }
          })
        );
      }),
      // Take control immediately
      self.clients.claim()
    ]).then(() => {
    })
  );
});

/**
 * Helpers
 */
const NETWORK_FIRST_TIMEOUT_MS = 8000;

function isCacheable(response) {
  return response && response.ok && response.status === 200 && response.type === 'basic';
}

function cacheCopy(request, response) {
  if (!isCacheable(response)) return;
  const copy = response.clone();
  caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {});
}

/**
 * Network-first. If the network is slow (timeout) or fails, fall back to the
 * cached copy. Used for everything that is code, so updates always win.
 */
function networkFirst(request, fallbackUrl) {
  return new Promise(resolve => {
    let settled = false;

    const finish = response => {
      if (settled) return;
      settled = true;
      resolve(response);
    };

    const fromCache = () =>
      caches.match(request, { ignoreSearch: true }).then(cached => {
        if (cached) return cached;
        return fallbackUrl ? caches.match(fallbackUrl) : undefined;
      });

    const timer = setTimeout(() => {
      fromCache().then(cached => { if (cached) finish(cached); });
    }, NETWORK_FIRST_TIMEOUT_MS);

    fetch(request)
      .then(response => {
        clearTimeout(timer);
        cacheCopy(request, response);
        finish(response);
      })
      .catch(() => {
        clearTimeout(timer);
        fromCache().then(cached => finish(cached || Response.error()));
      });
  });
}

/**
 * Cache-first with background refresh. Used for images, fonts and the
 * version-pinned vendor/ libraries, which do not change under the same URL.
 */
function cacheFirst(request) {
  return caches.match(request).then(cached => {
    if (cached) {
      return cached;
    }
    return fetch(request).then(response => {
      cacheCopy(request, response);
      return response;
    });
  });
}

const CODE_EXTENSIONS = /\.(?:html|js|css|json)$/i;
const STATIC_EXTENSIONS = /\.(?:jpeg|jpg|png|svg|webp|gif|ico|woff|woff2|ttf)$/i;

/**
 * Fetch Event
 */
self.addEventListener('fetch', event => {
  const { request } = event;

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Only handle http(s) requests to this site. Everything else (Firebase,
  // CDNs, extensions) goes straight to the browser untouched.
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;
  if (EXTERNAL_DOMAINS.some(domain => url.hostname.includes(domain))) return;

  // Private pages are never stored or served from the cache: the server must check every visit.
  if (/^\/(admin|teacher|pupil|cbt|print-class|print-results|receipt)(\.html)?\/?$/i.test(url.pathname)) {
    event.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
    return;
  }

  // Page navigations: network-first, offline page as the last resort
  const isPage = request.mode === 'navigate' ||
    (request.headers.get('accept') || '').includes('text/html');

  if (isPage) {
    event.respondWith(networkFirst(request, '/offline.html'));
    return;
  }

  // Code: always prefer the live version
  if (CODE_EXTENSIONS.test(url.pathname)) {
    event.respondWith(networkFirst(request));
    return;
  }

  // Images, fonts: cache-first
  if (STATIC_EXTENSIONS.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Anything else: let the browser handle it normally
});

/**
 * Message Event - Handle cache updates
 */
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  
  if (event.data && event.data.type === 'CACHE_URLS') {
    event.waitUntil(
      caches.open(CACHE_NAME).then(cache => {
        return cache.addAll(event.data.urls);
      })
    );
  }
});

/**
 * Background Sync - Queue failed requests
 */
self.addEventListener('sync', event => {
  
  if (event.tag === 'sync-data') {
    event.waitUntil(syncPendingData());
  }
});

async function syncPendingData() {
  // Implement sync logic as needed
  return Promise.resolve();
}

/**
 * Push Notifications (sent by the school server, worker/announcements.js)
 */
self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data.text() };
  }

  const options = {
    body: data.body || 'You have a new notice from the school.',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    vibrate: [200, 100, 200],
    data: { url: data.url || '/login' },
    requireInteraction: data.priority === 'urgent'
  };
  // Same announcement again = replace the old alert instead of piling up
  if (data.tag) {
    options.tag = data.tag;
    options.renotify = true;
  }

  event.waitUntil(Promise.all([
    self.registration.showNotification(data.title || 'Fahmid School', options),
    // An open portal fetches the new letter straight away
    clients.matchAll({ type: 'window' }).then(list => list.forEach(c => c.postMessage({ type: 'new-announcement' })))
  ]));
});

/**
 * Notification Click: go to the open portal if there is one, otherwise open it.
 */
self.addEventListener('notificationclick', event => {
  event.notification.close();

  const target = new URL((event.notification.data && event.notification.data.url) || '/login', self.location.origin);
  const page = url => new URL(url).pathname.replace(/\.html$/, '');

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      const open = list.find(c => page(c.url) === page(target.href));
      if (!open) return clients.openWindow(target.href);
      const id = target.searchParams.get('announcement');
      if (id) open.postMessage({ type: 'open-announcement', id });
      return open.focus();
    })
  );
});

/**
 * Periodic cleanup of old cache entries
 */
async function cleanupOldCache() {
  const cache = await caches.open(CACHE_NAME);
  const requests = await cache.keys();
  const now = Date.now();
  
  for (const request of requests) {
    const response = await cache.match(request);
    if (response) {
      const dateHeader = response.headers.get('date');
      if (dateHeader) {
        const age = now - new Date(dateHeader).getTime();
        if (age > MAX_CACHE_AGE) {
          await cache.delete(request);
        }
      }
    }
  }
}

// Run cleanup each time the worker activates (timers do not survive in a
// service worker that the browser stops between events).
self.addEventListener('activate', event => {
  event.waitUntil(cleanupOldCache().catch(err => console.error('[SW] Cleanup error:', err)));
});
