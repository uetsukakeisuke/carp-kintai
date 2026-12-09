// 最小限のサービスワーカー：アプリとしてインストールできるようにし、通信できないときは案内を出す。
// 勤怠データはキャッシュしない（常に最新を表示するため）。
// ナビゲーションプリロード：サービスワーカーの起動を待たずにページの読み込みを始める（起動待ちのぶん速くなる）。
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  try { if (self.registration.navigationPreload) await self.registration.navigationPreload.enable(); } catch { /* 対応していないブラウザ */ }
  await self.clients.claim();
})()));
const offline = () => new Response(
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font-family:sans-serif;padding:24px"><h2>通信できません</h2><p>電波の良い場所で、もう一度開いてください。打刻は記録されていません。</p></body>',
  { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith((async () => {
    try {
      const pre = await e.preloadResponse;
      if (pre) return pre;
      return await fetch(e.request);
    } catch {
      return offline();
    }
  })());
});

// 通知（ポップアップ）：サーバーから届いた知らせを出し、押したらその画面を開く
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'カープ勤怠', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'カープ勤怠', {
    body: d.body || '', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/' },
    icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', lang: 'ja',
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if ('focus' in c) { try { await c.navigate(url); } catch { /* 別のページは開き直す */ } return c.focus(); }
    }
    return self.clients.openWindow(url);
  })());
});
