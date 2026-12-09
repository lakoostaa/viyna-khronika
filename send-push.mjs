// Розсилка push-сповіщень усім, хто підписався на сайті.
// Запускається за розкладом у GitHub Actions: перевіряє, чи з'явилися нові записи, і сповіщає підписників.
import webpush from 'web-push';

const DB = (process.env.DB_URL || '').replace(/\/+$/, '');
const PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY;
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;

if (!DB || !PUBLIC_KEY || !PRIVATE_KEY) {
    console.error('Не задано DB_URL або VAPID-ключі (перевірте secret VAPID_PRIVATE_KEY).');
    process.exit(1);
}

webpush.setVapidDetails('mailto:admin@pizdabol.ua', PUBLIC_KEY, PRIVATE_KEY);

const PANELS = { 'news-panel': 'Новини', 'war-panel': 'Війна', 'ads-panel': 'Реклама' };
const ITEM_START = /<(?:article|div) class="(?:entry-card|status-alert)[^"]*"[^>]*>/g;

async function dbGet(path) {
    const res = await fetch(`${DB}/${path}.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
    return res.json();
}

async function dbPut(path, value) {
    const res = await fetch(`${DB}/${path}.json`, { method: 'PUT', body: JSON.stringify(value) });
    if (!res.ok) throw new Error(`PUT ${path}: ${res.status}`);
}

async function dbDelete(path) {
    await fetch(`${DB}/${path}.json`, { method: 'DELETE' });
}

function stripText(html) {
    return html
        .replace(/<[^>]*>/g, ' ')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\d{2}\.\d{2}\.\d{4}\s*•\s*\d{2}:\d{2}(?::\d{2})?\s*/, '')
        .replace(/^(Новини|Інформація|Реклама|Оновлення)\s+/, '')
        .slice(0, 140);
}

function analyze(html) {
    const result = {};
    for (const id of Object.keys(PANELS)) {
        const start = html.indexOf(`id="${id}"`);
        if (start < 0) {
            result[id] = { count: 0, first: '' };
            continue;
        }
        const next = html.indexOf('<section', start + 10);
        const chunk = html.slice(start, next < 0 ? undefined : next);
        const starts = [];
        let m;
        ITEM_START.lastIndex = 0;
        while ((m = ITEM_START.exec(chunk)) !== null) starts.push(m.index);
        const first = starts.length ? stripText(chunk.slice(starts[0], starts[1] ?? undefined)) : '';
        result[id] = { count: starts.length, first };
    }
    return result;
}

const content = await dbGet('pizdabol_content');
if (typeof content !== 'string' || !content.trim()) {
    console.log('Вмісту в базі ще немає — нічого розсилати.');
    process.exit(0);
}

const now = analyze(content);
const nowCounts = Object.fromEntries(Object.entries(now).map(([id, v]) => [id, v.count]));
const state = await dbGet('push_state');

if (!state) {
    await dbPut('push_state', nowCounts);
    console.log('Перший запуск: збережено початковий стан.', nowCounts);
    process.exit(0);
}

const news = Object.keys(PANELS).filter((id) => (nowCounts[id] || 0) > (state[id] || 0));

if (!news.length) {
    if (JSON.stringify(nowCounts) !== JSON.stringify(state)) await dbPut('push_state', nowCounts);
    console.log('Нових записів немає.');
    process.exit(0);
}

const subs = (await dbGet('push_subs')) || {};
const entries = Object.entries(subs);
console.log(`Нових розділів: ${news.length}, підписників: ${entries.length}`);

for (const id of news) {
    const added = nowCounts[id] - (state[id] || 0);
    const payload = JSON.stringify({
        title: `Pizdabol.ua • ${PANELS[id]}`,
        body: added > 1 ? `Нових записів: ${added}. ${now[id].first}`.slice(0, 160) : (now[id].first || 'Додано новий запис'),
        tab: id,
        tag: `pizdabol-${id}-${nowCounts[id]}`
    });

    await Promise.allSettled(entries.map(async ([subId, sub]) => {
        try {
            await webpush.sendNotification(sub, payload, { TTL: 86400, urgency: 'high' });
        } catch (err) {
            if (err.statusCode === 404 || err.statusCode === 410) {
                await dbDelete(`push_subs/${subId}`);
                console.log('Видалено недійсну підписку', subId);
            } else {
                console.log('Помилка відправки', subId, err.statusCode || err.message);
            }
        }
    }));
}

await dbPut('push_state', nowCounts);
console.log('Готово.');
