/**
 * THE WEB APP'S SERVICE WORKER: phone and desktop push notifications, and nothing else.
 *
 * Ported from the phone app's (mobile/public/sw.js), push half only. services/notify sends
 * { title, body, url, image?, icon?, tag? }; this shows it (the post's picture as the big image and
 * the poster's face or the coin's logo as the icon where the platform draws them; an iPhone shows the
 * app's icon and the words) and a tap opens the right screen. The tag makes a repeat replace the
 * first rather than stack. Subscribing happens in the page (src/session/push.ts), never here.
 *
 * ★ THE ALERT SERVICE WRITES THE PHONE APP'S LINKS (`/#/post/<id>`, `/#/token/solana:<mint>`,
 *   `/#/story/<id>`, `/#/alerts`, `/#/feed/notifications`). They are turned into this app's paths
 *   here (`webPath`): /post/<id>, /coin/<mint>, /narratives/<id>, /activity. A link that is already a
 *   plain path is kept; anything else opens Activity. Nothing on the server had to change.
 *
 * ★ A TAP OPENS THE SCREEN WHETHER THE APP IS CLOSED, IN THE BACKGROUND OR OPEN. An open window is
 *   sent { type: 'insidor-open', path } and focused; the page goes there itself (src/main.tsx). A
 *   window that refuses focus is not trusted to have heard: the path is opened afresh.
 *
 * ★ IT CACHES NOTHING AND ANSWERS NO REQUEST. There is no fetch handler: every page and every read
 *   comes from the network, so this worker can never serve a stale app or a stale number.
 *
 * ★ IT REPLACES THE PHONE APP'S WORKER ON THE SAME DOMAIN. It lives at the same address (/sw.js,
 *   scope /), so a browser that holds the phone app's worker takes this one at its next update check;
 *   `activate` then deletes every cache that worker kept (its app shell above all), so an installed
 *   home-screen app stops opening the old app the moment this worker takes over.
 *
 * What breaks if changed carelessly: renaming this file or narrowing its scope leaves the phone app's
 * worker in charge on insidor.app, serving its cached shell forever.
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      /* Every cache a previous worker kept: this one keeps none. */
      for (const key of await caches.keys()) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

const https = (v) => (typeof v === 'string' && /^https:\/\/\S+$/.test(v) ? v : undefined);

/** The phone app's link as this app's path. */
function webPath(url) {
  if (typeof url !== 'string' || !url.startsWith('/')) return '/activity';
  const at = url.indexOf('#');
  if (at < 0) return url === '/' ? '/app' : url;
  const hash = url.slice(at + 1);
  const parts = hash.split('?')[0].split('/').filter(Boolean);
  const [head, raw] = parts;
  let id = '';
  try {
    id = raw === undefined ? '' : decodeURIComponent(raw);
  } catch {
    id = '';
  }
  /* The web router reads ids as written ("x:123", "n-x:456"), so only plain id characters pass. */
  if (!/^[A-Za-z0-9:_.-]+$/.test(id)) return '/activity';
  if (head === 'post') return `/post/${id}`;
  if (head === 'token') return `/coin/${id.replace(/^solana:/, '')}`;
  if (head === 'story') return `/narratives/${id}`;
  return '/activity';
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' && data.title !== '' ? data.title : 'Insidor';
  const path = webPath(data.url);
  const image = https(data.image);
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      icon: https(data.icon) ?? '/icons/icon-192.png',
      ...(image === undefined ? {} : { image }),
      badge: '/icons/icon-192.png',
      data: { path },
      tag: typeof data.tag === 'string' && data.tag !== '' ? data.tag : path,
    }).then(async () => {
      /* Open tabs read their alert list now, so the bell is never behind this notification (session/alerts.ts). */
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of windows) w.postMessage({ type: 'insidor-alert' });
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const path = typeof event.notification.data?.path === 'string' ? event.notification.data.path : '/activity';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const ours = windows.filter((w) => new URL(w.url).origin === self.location.origin);
      const open = ours.find((w) => w.focused) ?? ours.find((w) => w.visibilityState === 'visible') ?? ours[0];
      if (open) {
        open.postMessage({ type: 'insidor-open', path });
        try {
          await open.focus();
          return;
        } catch {
          /* Refused (an iPhone can list a window it will not bring forward): opened afresh below. */
        }
      }
      await self.clients.openWindow(path);
    })(),
  );
});
