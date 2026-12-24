// Precaches the whole app; after the first visit it never needs the network.
// On deploy, tools/stamp-sw.mjs replaces "dev" with a content hash, so the cache
// gets a new name exactly when one of the files changes.
const CACHE = 'fotodrucker-shell-dev';
const SHELL = [
  './',
  'index.html',
  'style.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/crop.js',
  'js/image.js',
  'js/printer.js',
  'js/protocol.js',
  'js/version.js',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable.png',
];

// Holds a photo between the share menu and the page (js/app.js, openShared).
const SHARED = 'fotodrucker-geteilt';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // Past the HTTP cache, so that a new cache never stores an outdated file.
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names.filter((name) => name !== CACHE && name !== SHARED).map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function receiveShared(request) {
  const photo = (await request.formData()).get('foto');
  if (photo) await (await caches.open(SHARED)).put('foto', new Response(photo));
  return Response.redirect('./?geteilt', 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === 'POST' && url.pathname.endsWith('/teilen')) {
    event.respondWith(receiveShared(request));
  } else if (request.method === 'GET' && url.origin === self.location.origin) {
    event.respondWith(
      caches
        .open(CACHE)
        .then((cache) => cache.match(request, { ignoreSearch: true }))
        .then((hit) => hit ?? fetch(request)),
    );
  }
});
