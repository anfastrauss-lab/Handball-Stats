// Behält die Website im Browser, damit sie auch ohne Internet aufgeht (Hallen-Scouting).
// Mit Internet kommt immer die neueste Fassung vom Server. Spielerdaten und der Zentralspeicher laufen nie hier durch.
const LAGER = 'scouting-1';
const DATEIEN = ['./', 'app-config.json', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(LAGER).then((c) => c.addAll(DATEIEN)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('scouting-') && n !== LAGER).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
// Erinnerungen für Trainer und Leitung
self.addEventListener('push', (e) => {
  let n = {}; try { n = e.data.json(); } catch (x) { /* ohne Inhalt */ }
  e.waitUntil(self.registration.showNotification(n.titel || 'Handball Stäfa', { body: n.text || 'Schau in der App nach.', tag: n.tag || 'erinnerung', renotify: true, icon: 'icon-192.png', lang: 'de-CH' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => { const [c] = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((w) => !/\/spieler\.html$/.test(new URL(w.url).pathname)); if (c) { c.postMessage('erinnerung'); return c.focus(); } return self.clients.openWindow('./#start'); })());
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), basis = new URL('./', self.location).pathname; if (e.request.method !== 'GET') return;
  if (/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) { // Schrift: aus dem Lager, sonst holen
    e.respondWith(caches.match(e.request).then((a) => a || fetch(e.request).then((r) => { const k = r.clone(); caches.open(LAGER).then((c) => c.put(e.request, k)); return r; }))); return;
  }
  if (u.origin !== self.location.origin || !u.pathname.startsWith(basis)) return;
  let name = u.pathname.slice(basis.length); if (name === 'index.html') name = ''; if (!DATEIEN.includes(name || './')) return;
  const schluessel = new URL(name || './', self.location).href;
  e.respondWith((async () => {
    const c = await caches.open(LAGER); if (self.navigator.onLine === false) { const a = await c.match(schluessel); if (a) return a; } // Flugmodus: sofort die gespeicherte Fassung
    const netz = fetch(e.request).then((r) => { if (r.ok) c.put(schluessel, r.clone()); return r; });
    const warte = new Promise((r) => setTimeout(r, 3000)); // schlechter Empfang: nach 3 Sekunden die gespeicherte Fassung
    try { const r = await Promise.race([netz, warte]); if (r) return r; } catch (x) { /* kein Netz */ }
    netz.catch(() => {}); return (await c.match(schluessel)) || netz;
  })());
});
