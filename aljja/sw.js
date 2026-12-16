"use strict";

const CACHE_PREFIX = "aljja-" + new URL(self.registration.scope).pathname + "-";
const CACHE_NAME = CACHE_PREFIX + "app-v14";
const FILES = [
  "./?v=14", "./index.html?v=14", "./styles.css?v=14", "./app.js?v=14", "./manifest.webmanifest",
  "./icon.svg", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png",
  "./runtime-config.js?v=14", "./jobs.js?v=14", "./research.js?v=14", "./compare.js?v=14", "./work24-source.png", "./fuel-prices.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(self.registration.scope)) return;
  if (new URL(request.url).pathname.startsWith(new URL("api/", self.registration.scope).pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok && response.type === "basic" && !/no-store/i.test(response.headers.get("Cache-Control") || "")) {
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      const cached = await cache.match(request, {ignoreSearch:true});
      if (cached) return cached;
      if (request.mode === "navigate") return (await cache.match("./index.html?v=14")) || Response.error();
      return Response.error();
    }
  })());
});

