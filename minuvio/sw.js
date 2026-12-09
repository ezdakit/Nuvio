// Service worker de MiNuvio:
//  · Guarda la interfaz para que abra rápido (red primero; caché si no hay conexión).
//    Solo los archivos de la app: Nuvio, TMDB, Wikidata y AllDebrid van siempre a la red.
//  · Recibe lo compartido con "Compartir → MiNuvio" (texto, enlaces y archivos .torrent).
//  · Gestiona los toques en las notificaciones de Debrid (botón "Visto").
const CACHE = 'minuvio-dev'; // la publicación lo sustituye por el commit
const KEEP = [CACHE, 'minuvio-acks', 'minuvio-share']; // cachés que no se borran al actualizar
const SHELL = ['./', 'index.html', 'app.js', 'debrid.js', 'debrid-cache.js', 'pelis.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
const scoped = p => new URL(p, self.registration.scope).href;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !KEEP.includes(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // Lo compartido llega por POST: el .torrent se guarda y la app se abre con el resto en la dirección.
  if (e.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const fd = await e.request.formData();
      const q = new URLSearchParams();
      for (const k of ['title', 'text', 'url']) { const v = fd.get(k); if (v) q.set(k, v); }
      const file = fd.getAll('torrent').find(f => f && f.size);
      if (file) {
        const c = await caches.open('minuvio-share');
        await c.put(scoped('./__shared-torrent'), new Response(file, { headers: { 'x-name': encodeURIComponent(file.name || 'archivo.torrent') } }));
        q.set('torrent', '1');
      }
      return Response.redirect(scoped('./?' + q.toString()), 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  const key = url.pathname.endsWith('/') ? new Request(url.origin + url.pathname) : e.request;
  e.respondWith(
    // no-cache: revalida siempre con GitHub Pages en vez de usar la caché HTTP del navegador.
    fetch(url.href, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return r;
    }).catch(() => caches.match(key, { ignoreSearch: true }))
  );
});

// Notificaciones de Debrid: "Visto" se apunta sin abrir la app (la app lo aplica al abrirse);
// tocar la notificación abre MiNuvio en la pestaña Debrid.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const ids = e.notification.data?.ids || [];
  e.waitUntil((async () => {
    if (e.action === 'ack') {
      const c = await caches.open('minuvio-acks');
      const key = scoped('./__acks');
      const prev = await c.match(key);
      const list = prev ? await prev.json() : [];
      await c.put(key, new Response(JSON.stringify([...list, ...ids])));
      return;
    }
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if ('focus' in w) { w.postMessage({ type: 'nav', hash: '#/debrid' }); return w.focus(); }
    }
    return self.clients.openWindow(scoped('./#/debrid'));
  })());
});
