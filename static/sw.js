const VERSION = 'v191';
const CACHE = 'monokakido-' + VERSION;
const ASSETS = ['/', '/static/md.js?' + VERSION, '/static/core.js?' + VERSION, '/static/lookup.js?' + VERSION, '/static/audio.js?' + VERSION, '/static/debug.js?' + VERSION, '/static/parts.js?' + VERSION, '/static/shell.js?' + VERSION, '/static/home.js?' + VERSION, '/static/study.js?' + VERSION, '/static/sheet.js?' + VERSION, '/static/chat.js?' + VERSION, '/static/pending.js?' + VERSION, '/static/words.js?' + VERSION, '/static/settings.js?' + VERSION, '/static/gestures.js?' + VERSION, '/static/app.js?' + VERSION, '/static/style.css?' + VERSION,
                '/static/manifest.json', '/static/icon-180.png', '/static/icon-512.png'];

// 安装时用 cache:'reload' 强制绕过 HTTP 缓存，否则会把旧文件再存一遍
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(ASSETS.map(u =>
        fetch(u, { cache: 'reload' }).then(r => c.put(u, r)))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 外壳：每次都带条件请求重新验证（no-cache），顺带更新缓存；断网才用缓存。
// 带版本号的资源地址（?v=N）内容不会变，直接用缓存，省一次往返。
// API 和音频永远走网络，避免学到旧数据。
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.pathname.startsWith('/api/') || u.pathname.startsWith('/audio/')) {
    return;
  }
  if (u.pathname.startsWith('/static/') && u.searchParams.has('v')) {
    e.respondWith(
      caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return r;
      }))
    );
    return;
  }
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then(r => {
        const copy = r.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return r;
      })
      .catch(() => caches.match(e.request))
  );
});

// Web Push：iOS のホーム画面 PWA は userVisibleOnly 購読のみ受け付けるため、
// 届いた Push は必ず通知として表示する（無表示の Push は失効の原因になる）。
self.addEventListener('push', e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = {}; }
  e.waitUntil(self.registration.showNotification(data.title || '単語帳', {
    body: data.body || '',
    icon: '/static/icon-180.png',
    badge: '/static/icon-180.png',
    tag: 'mk-due-reminder',
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if ('focus' in c) { c.navigate(url); return c.focus(); }
    return clients.openWindow(url);
  }));
});
