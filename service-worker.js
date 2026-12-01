
const CACHE_NAME = "swiss-fuel-price-v1.6.0";

const APP_FILES = [
  "./",
  "./index.html"
];

// INSTALLATION
self.addEventListener("install", event => {

  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_FILES))
      .then(() => self.skipWaiting())
  );

});

// SUPPRESSION DES ANCIENS CACHES
self.addEventListener("activate", event => {

  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key =>
            key.startsWith("swiss-fuel-price") &&
            key !== CACHE_NAME
          )
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );

});

// GESTION DES REQUETES
self.addEventListener("fetch", event => {

  const request = event.request;
  const url = new URL(request.url);

  // Ne jamais mettre les prix API en cache
  if (request.method !== "GET") return;

  if (url.pathname.includes("/api/")) return;

  if (url.origin !== self.location.origin) return;

  // Toujours privilegier la version en ligne
  event.respondWith(

    fetch(request)

      .then(response => {

        if (response.ok) {

          const copy = response.clone();

          caches.open(CACHE_NAME)
            .then(cache => cache.put(request, copy))
            .catch(() => {});

        }

        return response;

      })

      .catch(async () => {

        const cache = await caches.open(CACHE_NAME);

        const cached = await cache.match(request);

        if (cached) return cached;

        if (request.mode === "navigate") {

          const fallback = await cache.match("./index.html");

          if (fallback) return fallback;

        }

        return new Response(
          "Connexion Internet indisponible",
          {
            status: 503,
            headers: {
              "Content-Type": "text/plain; charset=utf-8"
            }
          }
        );

      })

  );

});
