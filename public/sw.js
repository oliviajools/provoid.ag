// Service Worker der KI-AG: zeigt Push-Benachrichtigungen an. Sonst nichts (kein Offline-Cache).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data ? event.data.text() : "" }; }
  const title = d.title || "AG-Fonds";
  event.waitUntil(self.registration.showNotification(title, {
    body: d.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data: { url: d.url || "/fonds" },
    tag: d.tag || undefined,
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const ziel = new URL((event.notification.data && event.notification.data.url) || "/fonds", self.location.origin).href;
  event.waitUntil((async () => {
    const fenster = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const f of fenster) {
      if (new URL(f.url).origin === self.location.origin && "focus" in f) { await f.focus(); if ("navigate" in f) await f.navigate(ziel); return; }
    }
    await self.clients.openWindow(ziel);
  })());
});
