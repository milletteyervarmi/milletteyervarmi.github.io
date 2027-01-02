// Uygulama olarak kurulabilsin ve bağlantı yokken son bilinenle açılsın.
// Önce hep ağ: yeni sürüm ya da yeni sayı varken eskisi gösterilmez.
const CACHE = "doluluk-2";
const SHELL = ["/", "/app.js", "/logic.js", "/style.css", "/manifest.webmanifest",
  "/font/literata-latin.woff2", "/font/literata-latin-ext.woff2"];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await cache.add("/data/live.json").catch(() => {}); // veri yoksa da kurulsun
  })());
});

self.addEventListener("activate", (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // Sayfanın tek kopyası olsun: /?utm=... ayrı saklanırsa eskisi yenisine karışır.
  const key = request.mode === "navigate" && url.pathname === "/" ? "/" : request;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    let response;
    try {
      response = await fetch(request);
    } catch (error) {
      const saved = await cache.match(key);
      if (saved) return saved;
      throw error;
    }
    if (response.ok) event.waitUntil(cache.put(key, response.clone()));
    return response.status >= 500 ? (await cache.match(key)) ?? response : response;
  })());
});
