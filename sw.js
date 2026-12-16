const CACHE_NAME = 'cvt-offline-v1';

const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './reader.js',
  './book-data.js',
  './cover.jpg',
  './manifest.json',
  './assets/apple-touch-icon.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/ill_01_chair.png',
  './assets/ill_02_two_chairs.png',
  './assets/ill_03_part1.png',
  './assets/ill_04_notebook.png',
  './assets/ill_05_part2.png',
  './assets/ill_06_mic.png',
  './assets/ill_07_part3.png',
  './assets/ill_08_suitcase.png',
  './assets/ill_09_lotus.png',
  './assets/ill_10_part4.png',
  './assets/ill_11_key.png',
  './assets/ill_12_part5.png',
  './assets/ill_13_clocks.png',
  './assets/ill_14_classroom.png',
];

const GOOGLE_FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Lora:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400&display=swap';

const FONT_ORIGINS = new Set([
  'https://fonts.googleapis.com',
  'https://fonts.gstatic.com',
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('cvt-offline-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (request.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached =
          (await cache.match(request, { ignoreSearch: true })) ||
          (await cache.match('./index.html')) ||
          (await cache.match('./'));
        if (cached) return cached;
        return fetch(request);
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        const response = await fetch(request);
        if (response && response.ok) {
          cache.put(request, response.clone());
        }
        return response;
      })
    );
    return;
  }

  if (FONT_ORIGINS.has(url.origin)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone());
        }
        return response;
      })
    );
  }
});

async function checkOfflineStatus() {
  const cache = await caches.open(CACHE_NAME);
  let cachedCount = 0;
  for (const asset of CORE_ASSETS) {
    const match = await cache.match(asset, { ignoreSearch: true });
    if (match) cachedCount += 1;
  }
  const fontsCss = await cache.match(GOOGLE_FONTS_URL);
  return {
    ready: cachedCount === CORE_ASSETS.length,
    cachedCount,
    totalCount: CORE_ASSETS.length,
    fontsCached: Boolean(fontsCss),
  };
}

async function cacheAllAssets(client, force) {
  const cache = await caches.open(CACHE_NAME);
  const total = CORE_ASSETS.length;
  let done = 0;
  let cachedCount = 0;

  for (const asset of CORE_ASSETS) {
    try {
      const existing = force ? null : await cache.match(asset, { ignoreSearch: true });
      if (existing) {
        cachedCount += 1;
      } else {
        const res = await fetch(asset, { cache: force ? 'reload' : 'default' });
        if (res && res.ok) {
          await cache.put(asset, res.clone());
          cachedCount += 1;
        }
      }
    } catch {
      // Keep going so we report accurate partial count if offline
    }
    done += 1;
    if (client) {
      client.postMessage({ type: 'OFFLINE_PROGRESS', done, total });
    }
  }

  let fontsCached = false;
  try {
    const cssRes = await fetch(GOOGLE_FONTS_URL, {
      mode: 'cors',
      cache: force ? 'reload' : 'default',
    });
    if (cssRes && cssRes.ok) {
      await cache.put(GOOGLE_FONTS_URL, cssRes.clone());
      const cssText = await cssRes.text();
      const fontUrls = Array.from(
        new Set(
          Array.from(cssText.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)).map(
            (m) => m[1]
          )
        )
      );
      await Promise.all(
        fontUrls.map(async (fontUrl) => {
          try {
            const existingFont = force ? null : await cache.match(fontUrl);
            if (!existingFont) {
              const fontRes = await fetch(fontUrl, { mode: 'cors' });
              if (fontRes && fontRes.ok) {
                await cache.put(fontUrl, fontRes);
              }
            }
          } catch {
            // Individual font subset failure is non-fatal
          }
        })
      );
      fontsCached = true;
    }
  } catch {
    // Font caching is best-effort; system fallback fonts still work offline
  }

  return {
    type: 'OFFLINE_DONE',
    ok: cachedCount === total,
    cachedCount,
    totalCount: total,
    fontsCached,
  };
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const replyPort = event.ports && event.ports[0];

  if (data.type === 'CHECK_STATUS') {
    event.waitUntil(
      checkOfflineStatus().then((status) => {
        if (replyPort) replyPort.postMessage(status);
        else if (event.source) event.source.postMessage({ type: 'OFFLINE_STATUS', ...status });
      })
    );
  } else if (data.type === 'CACHE_ALL') {
    event.waitUntil(
      cacheAllAssets(event.source, Boolean(data.force)).then((result) => {
        if (replyPort) replyPort.postMessage(result);
        else if (event.source) event.source.postMessage(result);
      })
    );
  } else if (data.type === 'CLEAR_CACHE') {
    event.waitUntil(
      caches.delete(CACHE_NAME).then((deleted) => {
        const res = { type: 'OFFLINE_CLEARED', ok: deleted };
        if (replyPort) replyPort.postMessage(res);
        else if (event.source) event.source.postMessage(res);
      })
    );
  }
});
