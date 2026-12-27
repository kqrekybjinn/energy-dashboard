const CACHE_NAME = "energy-dashboard-v19";
const CORE_ASSETS = [
  "./",
  "./ra6w1.html", "./ra6w1.css", "./ra6w1.js", "./ra6w1-ask.js", "./setup.html",
  "./ra6w1-power.js", "./ra6w1-power.json", "./ra6w1-supply.js", "./ra6w1-frame.js",
  "./index.html",
  "./styles.css",
  "./site-nav.js",
  "./vendor/mqtt-5.10.3.js",
  "./app.js",
  "./cloud.js",
  "./config.js",
  "./mqtt-source.js",
  "./protocol.js",
  "./manifest.webmanifest",
];

const NETWORK_ONLY = ["/version.json"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key.startsWith("energy-dashboard-") && key !== CACHE_NAME).map((key) => caches.delete(key)),
      ),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin || url.pathname.endsWith("/api/status")) return;

  // The configuration contains public site settings. Keep provisioning available offline.
  if (url.pathname.endsWith("/config.js")) {
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
    return;
  }
  if (event.request.cache === "no-store" || NETWORK_ONLY.some((p) => url.pathname.endsWith(p))) {
    event.respondWith(fetch(event.request, { cache: "no-store" }));
    return;
  }

  event.respondWith(
    // The view query changes the selected tab, not the index document.
    caches.match(event.request, { ignoreSearch: url.pathname.endsWith("/index.html") }).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      });
    }),
  );
});
