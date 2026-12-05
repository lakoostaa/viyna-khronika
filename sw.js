// Service worker для Pizdabol.ua
const CACHE = 'pizdabol-v1';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// Спочатку мережа (щоб завжди була свіжа версія), якщо інтернету нема — кеш
self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        fetch(req)
            .then((res) => {
                const copy = res.clone();
                caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
                return res;
            })
            .catch(() => caches.match(req).then((hit) => hit || caches.match('./')))
    );
});

// Готово до справжніх push-повідомлень (якщо пізніше підключити Firebase Cloud Messaging)
self.addEventListener('push', (event) => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch (_) {}
    const title = data.title || 'Pizdabol.ua';
    event.waitUntil(self.registration.showNotification(title, {
        body: data.body || 'Додано новий запис',
        icon: './icon-192.png',
        data: { tab: data.tab || 'news-panel' }
    }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const tab = (event.notification.data && event.notification.data.tab) || 'news-panel';
    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
            if (list.length) {
                const client = list[0];
                client.postMessage({ type: 'open-tab', tab });
                return client.focus();
            }
            return self.clients.openWindow('./');
        })
    );
});
