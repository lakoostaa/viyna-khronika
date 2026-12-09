// Service worker для Pizdabol.ua
const CACHE = 'pizdabol-v2';
const META = 'pizdabol-meta';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== META).map((k) => caches.delete(k))))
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

// --- Фонова перевірка новин (працює лише там, де браузер підтримує periodic sync) ---
async function readMeta() {
    const c = await caches.open(META);
    const r = await c.match('./__meta');
    return r ? r.json() : null;
}

async function writeMeta(meta) {
    const c = await caches.open(META);
    await c.put('./__meta', new Response(JSON.stringify(meta)));
}

function countItems(html) {
    return (String(html).match(/class="(?:entry-card|status-alert)[ "]/g) || []).length;
}

async function checkForNews() {
    const meta = await readMeta();
    if (!meta || !meta.dbUrl) return;
    try {
        const res = await fetch(meta.dbUrl + '/pizdabol_content.json?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (typeof data !== 'string') return;
        const count = countItems(data);
        if (count > meta.count) {
            await self.registration.showNotification('Pizdabol.ua', {
                body: 'Є нові записи — відкрийте, щоб прочитати',
                icon: './icon-192.png',
                tag: 'pizdabol-new',
                data: { tab: 'news-panel' }
            });
        }
        await writeMeta({ dbUrl: meta.dbUrl, count });
    } catch (_) {}
}

self.addEventListener('periodicsync', (event) => {
    if (event.tag === 'pizdabol-check') {
        event.waitUntil(checkForNews());
    }
});

self.addEventListener('message', (event) => {
    const d = event.data || {};
    if (d.type === 'meta' && d.dbUrl) {
        event.waitUntil(writeMeta({ dbUrl: d.dbUrl, count: d.count || 0 }));
    }
});

// Готово до справжніх push-повідомлень (якщо пізніше підключити Firebase Cloud Messaging)
self.addEventListener('push', (event) => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch (_) {}
    const title = data.title || 'Pizdabol.ua';
    event.waitUntil(self.registration.showNotification(title, {
        body: data.body || 'Додано новий запис',
        icon: './icon-192.png',
        tag: data.tag || undefined,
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
