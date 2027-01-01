/* TDTB service worker - network first (revalidating every file), cache as the offline safety net. */
const CACHE = 'tdtb-v45';
const SHELL = [
  './',
  './index.html',
  './tokens.css',
  './styles.css',
  './natural.js',
  './app.js',
  './manifest.webmanifest',
  './assets/favicon.svg',
  './assets/grove/atlas.png',
  './assets/grove/trees.png',
  './assets/grove/rocks.png',
  './assets/grove/biome-ground.png',
  './assets/grove/biome-trees.png',
  './assets/grove/biome-rocks.png',
  './assets/grove/peaks.png',
  './assets/grove/props.png',
  './assets/grove/critters.png',
  './assets/cat/sprites/idle.png',
  './assets/cat/sprites/walk.png',
  './assets/cat/sprites/run.png',
  './assets/cat/sprites/jump.png',
  './assets/cat/sprites/run-jump.png',
  './assets/cat/sprites/attack.png',
  './assets/cat/sprites/hurt.png',
  './assets/cat/sprites/sleep.png',
  './assets/cat/sounds/purr.wav',
  './assets/cat/sounds/meow-soft.wav',
  './assets/cat/sounds/meow-hungry.wav',
  './assets/cat/sounds/meow-purr.wav',
  './assets/cat/sounds/mrrp.wav',
  './assets/cat/sounds/kitten.wav',
  './assets/cat/sounds/chirp.mp3',
  './assets/fonts/plus-jakarta-sans-latin.woff2',
  './assets/fonts/instrument-serif-latin.woff2',
  './assets/fonts/instrument-serif-italic-latin.woff2',
  './assets/fonts/ibm-plex-mono-400-latin.woff2',
  './assets/fonts/ibm-plex-mono-500-latin.woff2',
  './assets/fonts/silkscreen-400-latin.woff2',
  './assets/fonts/silkscreen-700-latin.woff2',
  './icons/favicon-32.png',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // `cache: 'no-cache'` revalidates with the server on every request, so an online visit can
  // never be answered with an old script/style from the browser's HTTP cache after an update.
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          // Navigations (including cache-busting ?v= launches) are cached under the shell key.
          const key = request.mode === 'navigate' ? './index.html' : request;
          caches.open(CACHE).then((cache) => cache.put(key, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const shell = await caches.match('./index.html');
          if (shell) return shell;
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      })
  );
});
