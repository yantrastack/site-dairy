// Site Diary service worker: app shell cache, an offline page, and Web Push.
// Pages are network-first (data must be fresh); static files are cache-first. API calls and uploads are never cached.
const V = "sd-v1";
const SHELL = ["/offline.html", "/icon-192.png", "/icon.svg"];

self.addEventListener("install", (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/")) return;
  if (r.mode === "navigate") {
    e.respondWith(fetch(r).catch(() => caches.match("/offline.html")));
    return;
  }
  if (u.pathname.startsWith("/_next/static/") || /\.(png|svg|ico|woff2)$/.test(u.pathname)) {
    e.respondWith(caches.match(r).then((hit) => hit || fetch(r).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(V).then((c) => c.put(r, copy)); } return res; })));
  }
});

self.addEventListener("push", (e) => {
  let m = { title: "Site Diary", body: "", url: "/app" };
  try { const j = e.data.json(); m = { ...m, ...(j.data ?? j) }; } catch {} // Firebase wraps ours in "data"
  e.waitUntil(self.registration.showNotification(m.title, { body: m.body, icon: "/icon-192.png", badge: "/icon-192.png", data: { url: m.url } }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || "/app";
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((ws) => {
    const w = ws.find((c) => new URL(c.url).origin === location.origin);
    return w ? w.navigate(url).then((c) => c?.focus()) : self.clients.openWindow(url);
  }));
});
