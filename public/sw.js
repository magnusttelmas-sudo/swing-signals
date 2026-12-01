self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "Aurum", body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "Aurum", { body: d.body || "", tag: d.tag, data: { url: d.url || "/" }, icon: "/icon.svg", badge: "/icon.svg", renotify: true }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    for (const w of ws) if ("focus" in w) { w.navigate(url); return w.focus(); }
    return clients.openWindow(url);
  }));
});
