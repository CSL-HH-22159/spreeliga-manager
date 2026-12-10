// Spreeliga-Manager · Offline-Speicher der App (ohne Ligapaket – das liegt in der Browser-Datenbank)
const VERSION = 'spreeliga-app-5';
const KERN = ['prototyp.html', 'sim/engine.js', 'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'grafik/monolog-kopf.png'];
const BILDER = ['archiv', 'buero-nacht', 'buero', 'chat-muster', 'kabine', 'kneipe', 'laterne', 'medaille', 'pokal', 'schale', 'studio', 'trophaeenraum', 'wimpel', 'wohnzimmer', 'titel'].map(n => `grafik/${n}.webp`);
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll([...KERN, ...BILDER])).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/ligapaket/')) return;
  const bild = /\.(webp|png)$/.test(url.pathname);
  if (bild) {   // Bilder: erst aus dem Speicher
    e.respondWith(caches.match(e.request).then(t => t || fetch(e.request).then(a => { const k = a.clone(); caches.open(VERSION).then(c => c.put(e.request, k)); return a; })));
  } else {      // Seite und Rechenmaschine: erst frisch aus dem Netz, offline aus dem Speicher
    e.respondWith(fetch(e.request).then(a => { const k = a.clone(); caches.open(VERSION).then(c => c.put(e.request, k)); return a; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
