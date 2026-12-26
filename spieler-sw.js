// Zeigt Benachrichtigungen auf dem Handy des Spielers. Speichert nichts und lädt nichts.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
const fenster = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => /\/spieler\.html$/.test(new URL(c.url).pathname));
self.addEventListener('push', (e) => {
  let n = {}; try { n = e.data.json(); } catch (x) { /* ohne Inhalt */ }
  e.waitUntil((async () => {
    await self.registration.showNotification(n.titel || 'Handball Stäfa', { body: n.text || 'Schau auf deiner Seite nach.', tag: n.tag || 'training', renotify: true, icon: 'icon-192.png', lang: 'de-CH' });
    for (const c of await fenster()) c.postMessage('neu');
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => { const [c] = await fenster(); if (c) { c.postMessage('neu'); return c.focus(); } return self.clients.openWindow('spieler.html'); })());
});
