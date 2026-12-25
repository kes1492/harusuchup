/* 하루수첩 서비스 워커: 앱 파일을 기기에 보관하여 바로 열리고 오프라인에서도 실행되게 한다.
   Google 서버와 주고받는 요청은 건드리지 않는다. */
const VERSION = 'harusuchup-1.0.1';
const SHELL = [
  './', 'app.css', 'app.js', 'logic.js', 'config.js', 'manifest.webmanifest',
  'fonts/display.woff2', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
const ROOT = new URL('./', self.location).pathname;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const put = (key, res) => caches.open(VERSION).then((c) => c.put(key, res)).catch(() => null);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(ROOT)) return;

  const isShell = req.mode === 'navigate' && (url.pathname === ROOT || url.pathname === ROOT + 'index.html');
  if (req.mode === 'navigate' && !isShell) return;
  const key = isShell ? ROOT : url.pathname;

  /* 설정 파일은 고친 내용이 바로 반영되도록 네트워크를 먼저 본다. */
  if (url.pathname.endsWith('/config.js')) {
    e.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          if (!res.ok) return res;
          put(key, res.clone());
          /* 브라우저가 이 파일을 따로 보관해 두고 옛 값을 쓰지 않도록 한다. */
          const headers = new Headers(res.headers);
          headers.set('Cache-Control', 'no-store');
          return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
        })
        .catch(() => caches.match(key).then((hit) => hit || Response.error()))
    );
    return;
  }

  /* 나머지는 보관본으로 즉시 응답하고, 뒤에서 새 버전을 받아 다음 실행에 반영한다. */
  e.respondWith(
    caches.match(key).then((hit) => {
      const fresh = fetch(req)
        .then((res) => { if (res.ok && res.type === 'basic') put(key, res.clone()); return res; })
        .catch(() => hit || Response.error());
      if (hit) { e.waitUntil(fresh); return hit; }
      return fresh;
    })
  );
});
