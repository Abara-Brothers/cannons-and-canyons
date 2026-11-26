// Cannons & Canyons service worker: turn nudges (Web Push), installability,
// and the offline app shell.
//
// This USED to cache nothing, on the reasoning that "a stale cache is worse
// than a cold load". That reasoning was right for a purely online game and is
// wrong now: ADR-001/BQ-007 require vs-CPU duel and solo golf to work with no
// network, and a page that cannot even load obviously cannot play.
//
// The staleness concern is answered by strategy rather than by refusing to
// cache. Navigations are NETWORK-FIRST, so an online player always gets the
// current build and can never be pinned to an old one; the cache is only
// consulted when the network genuinely fails. Static assets are
// stale-while-revalidate: instant from cache, refreshed in the background for
// next time.
//
// NOTE for the native app: this file is irrelevant there. A Capacitor build
// loads its assets from the bundle, so offline loading is already free. This
// exists for the web/PWA path only.
// Bumped with every ?v= asset stamp (cc-vN always equals ?v=N), so activate()
// drops the old cache outright and a returning
// player never runs the previous app.js under the new index.html (ISSUE-038).
// House rule 7c fails the suite if this number and the stamp ever disagree.
const VERSION = 'cc-v16';
const SHELL = [
  './',
  'index.html',
  'app.js?v=16',
  'cloud.js?v=16',
  'config.js?v=16',
  'errors.js?v=16',
  'camera-follow.js?v=16',  // the shot-follow camera, which app.js calls every frame
  'game-core.js',        // the authoritative simulation — offline play needs it
  'room-engine.js',      // rooms/turns/bots — the other half of an offline match
  // The World Boss loads lazily (loadWB in app.js), so index.html cannot carry
  // these and house rule 7b cannot see them: rule 7f is what keeps this block
  // whole. The ES modules are asked for bare, so they are listed bare; the art
  // scripts are asked for with host.assetV, the app stamp, so they carry it and
  // move with it every release. (No apostrophes in this block, as above.)
  'wb/wb.js',
  'wb/wb-clock.js',
  'wb/wb-world.js',
  'wb/wb-state.js',
  'wb/wb-shells.js',
  'wb/wb-camera.js',
  'wb/wb-markers.js',
  'wb/wb-detail.js',
  'wb/wb-sprites.js',
  'wb/wb-draw.js',
  'wb/wb-hud.js',
  'wb/wb-cinema.js',
  'wb/wb-card.js',
  'wb/wb-const.js',
  'wb/arena-ground.js',
  'wb/boss-script.js',
  'wb/hit-volumes.js',
  'wb/shot-state.js',
  'wb/art/wb-geom.js?v=16',
  'wb/art/arenas.js?v=16',
  'wb/art/wb-kit.js?v=16',
  'wb/art/boss-cratermaw.js?v=16',
  'wb/art/boss-scorpion.js?v=16',
  'wb/art/boss-hydra.js?v=16',
  'wb/art/boss-stormwing.js?v=16',
  'wb/art/boss-warden.js?v=16',
  'styles.css?v=16',
  'bay.js?v=16',          // the Launch Bay front end
  'intro.js?v=16',        // the cold-start intro: an offline launch plays it too
  'fonts/barlow-500.woff2',
  'fonts/barlow-600.woff2',
  'fonts/barlow-700.woff2',
  'fonts/rajdhani-500.woff2',
  'fonts/rajdhani-600.woff2',
  'fonts/rajdhani-700.woff2',
  'fonts/jetbrains-mono-var.woff2',
  'bay/alpine-wide.jpg',
  'bay/desert-wide.jpg',
  'bay/ice-wide.jpg',
  'bay/ruins-wide.jpg',
  'bay/volcanic-wide.jpg',
  // The mode cards: stills from the game, one per mode for each place a card
  // is shown (bay.js cardArt). STAMPED, unlike the art above, because bay.js
  // asks for them with its own ?v= and a cache answers only the exact URL it
  // holds; house rule 7e keeps these in step with the stamp in index.html.
  // (No apostrophes in this list: house-rules reads it by quoted string.)
  'bay/card-duel-board.webp?v=16',
  'bay/card-duel-tall.webp?v=16',
  'bay/card-duel-wide.webp?v=16',
  'bay/card-ffa-board.webp?v=16',
  'bay/card-ffa-tall.webp?v=16',
  'bay/card-ffa-wide.webp?v=16',
  'bay/card-boss-board.webp?v=16',
  'bay/card-boss-tall.webp?v=16',
  'bay/card-boss-wide.webp?v=16',
  'bay/card-aliens-board.webp?v=16',
  'bay/card-aliens-tall.webp?v=16',
  'bay/card-aliens-wide.webp?v=16',
  'bay/card-golf-board.webp?v=16',
  'bay/card-golf-tall.webp?v=16',
  'bay/card-golf-wide.webp?v=16',
  'manifest.webmanifest',
  'privacy.html',        // reachable offline: it is a store requirement (ISSUE-013)
  'delete-account.html', // the web deletion pathway Play requires (no apostrophes here:
                         // house-rules parses this list by single-quoted string)
  'icons/icon.svg',
  'icons/icon-32.png',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-512-maskable.png',
  'icons/favicon-16.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    // addAll() is all-or-nothing: one 404 and the whole worker fails to
    // install, silently leaving the app with no offline support at all.
    // Cache individually so a single missing icon cannot cost us the shell.
    await Promise.all(SHELL.map(async (url) => {
      try { await cache.add(new Request(url, { cache: 'reload' })); }
      catch (err) { console.warn('[sw] could not precache', url, err); }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;      // never touch other origins
  // /push/* is state, not an asset, and /ws never reaches fetch anyway.
  if (url.pathname.startsWith('/push/')) return;
  // A SQUAD LINK'S PAGE IS LEFT TO THE NETWORK. /squad/CODE is the download
  // page a shared squad link opens in a browser, and it must never be the game
  // (owner, 2026-10-10). Handled below, an offline visit would get the cached
  // GAME SHELL, broken besides, since its relative assets resolve under
  // /squad/; and every code visited online would be cached under its own name.
  // It is no part of the offline game, so the worker does not touch it.
  if (url.pathname === '/squad' || url.pathname.startsWith('/squad/')) return;

  // Navigations: network-first so an online player is never stuck on an old
  // build; cached shell only when the network actually fails.
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      // Which document is this navigation for? Only the GAME may be written
      // back as the offline shell. Storing every navigation under
      // 'index.html' meant a visit to /privacy.html (or /delete-account.html)
      // OVERWROTE the shell — and the next offline launch opened the privacy
      // policy instead of the game, with no way back while offline.
      const isGame = url.pathname === '/' || url.pathname === '/index.html';
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          const cache = await caches.open(VERSION);
          // Each document updates its OWN cache entry, never another's.
          cache.put(isGame ? 'index.html' : url.pathname.replace(/^\//, ''), fresh.clone());
        }
        return fresh;
      } catch {
        // Offline: serve the requested document if we have it, and fall back
        // to the game shell only for a navigation that WAS the game.
        const own = isGame ? null : await caches.match(url.pathname.replace(/^\//, ''));
        return own || (await caches.match('index.html')) || (await caches.match('./')) || Response.error();
      }
    })());
    return;
  }

  // Static assets: stale-while-revalidate.
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req);
    const net = fetch(req).then((res) => {
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    return hit || (await net) || Response.error();
  })());
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch {}
  e.waitUntil(self.registration.showNotification(data.title || 'Cannons & Canyons', {
    body: data.body || 'Your turn is up.',
    icon: '/icons/icon-180.png',
    badge: '/icons/icon-180.png',
    // The COLLAPSE KEY, chosen by the sender. A turn nudge sends 'cc-turn' and a
    // newer one replaces the old, which is what we want. A squad invite sends
    // 'cc-squad-<code>' and must sit BESIDE an unread turn alert rather than
    // wipe it (R13). Absent — an older server, or a payload from before this
    // line — the historical behaviour is unchanged.
    tag: data.tag || 'cc-turn',
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if ('focus' in c) { c.navigate(url); return c.focus(); }
    }
    return clients.openWindow(url);
  }));
});
