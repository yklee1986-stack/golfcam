// 오프라인 캐시 (앱 파일 + 코스 데이터). 버전 올리면 새로 받음.
const V = 'golfcam-v4';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'data/courses.json',
  'js/app.js', 'js/db.js', 'js/geo.js', 'js/model.js', 'js/holeview.js', 'js/recorder.js', 'js/scorecard.js', 'js/zip.js', 'js/native.js',
  'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))));
  self.clients.claim();
});
// 네트워크 우선, 실패하면 캐시 (골프장에서 데이터 끊겨도 동작)
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then((r) => {
      const copy = r.clone();
      caches.open(V).then((c) => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
