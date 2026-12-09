// שומר עותק של קבצי האפליקציה כדי שתעבוד גם בלי אינטרנט.
// שיטה: "רשת קודם" – תמיד מנסים להביא את הקובץ העדכני; העותק השמור משמש רק כשאין אינטרנט.
// כך גרסה חדשה מופיעה בטעינה הבאה, בלי צורך להעלות מספר גרסה.
const CACHE = 'vaccines-v8';
const FILES = ['./', 'index.html', 'style.css', 'config.js', 'app.js', 'sync.js', 'manifest.json', 'icon.svg'];

self.addEventListener('install', (e) => {
  self.skipWaiting(); // להפעיל מיד את הגרסה החדשה, בלי לחכות שכל הלשוניות ייסגרו
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)));
});

self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()) // לקחת שליטה גם על דפים שכבר פתוחים
));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  // רק קבצים שלנו (GET); בקשות הגיבוי ל-Google Sheets הולכות ישר לרשת
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req))
  );
});
