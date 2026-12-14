// Service worker: офлайн-работа и обновление без переустановки.
// Стратегия «сначала сеть»: при открытии онлайн берутся свежие файлы (правки контента на GitHub видны
// при следующем открытии), ответ кладётся в кэш; без сети или при долгом ответе — версия из кэша.
const VERSION = 'mf-v2';
const SHELL = [
  './', 'index.html', 'app.js', 'logic.js', 'styles.css', 'manifest.webmanifest',
  'data/config.json', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
];
const NETWORK_TIMEOUT = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(SHELL);
    // файлы курсов перечислены в конфиге — кладём их в кэш сразу, чтобы офлайн работал с первого запуска
    try {
      const cfg = await (await cache.match('data/config.json')).json();
      const files = [...new Set((cfg.tracks || []).flatMap((t) => (t.courses || []).map((c) => c.file)).filter(Boolean))];
      await Promise.all(files.map((f) => cache.add(f).catch(() => {})));
    } catch { /* конфиг не разобрался — курсы попадут в кэш при первом открытии */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req, { ignoreSearch: true });
    const network = fetch(req).then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    });
    if (!cached) return network;
    // есть копия в кэше — ждём сеть не дольше NETWORK_TIMEOUT
    const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), NETWORK_TIMEOUT));
    return Promise.race([network.catch(() => cached), timeout]);
  })());
});
