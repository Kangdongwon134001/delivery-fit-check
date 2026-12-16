"use strict";

const CACHE_PREFIX = "aljja-" + new URL(self.registration.scope).pathname + "-";
const CACHE_NAME = CACHE_PREFIX + "app-v6";
const FILES = [
  "./?v=6", "./index.html?v=6", "./styles.css?v=6", "./app.js?v=6", "./manifest.webmanifest",
  "./icon.svg", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png",
  "./runtime-config.js?v=6", "./jobs.js?v=6", "./work24-source.png"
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
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok && response.type === "basic") await cache.put(request, response.clone());
      return response;
    } catch (error) {
      const cached = await cache.match(request, {ignoreSearch:true});
      if (cached) return cached;
      if (request.mode === "navigate") return (await cache.match("./index.html?v=6")) || Response.error();
      return Response.error();
    }
  })());
});

