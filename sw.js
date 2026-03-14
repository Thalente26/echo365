const CACHE_NAME = 'echo-v1';

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/auth.html',
  '/dashboard.html',
  '/style.css',
  '/app.js',
  '/engine.js',
  '/dashboard.js',
  '/echo-icon.png',
  '/echo-logo.png',
  '/manifest.json'
];

// ── INSTALL ────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

// ── ACTIVATE: wipe old caches ──────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// ── FETCH: network first, cache fallback ───────────
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Never intercept API calls — always go to network
  if (
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('paystack') ||
    url.pathname.includes('/functions/v1/')
  ) {
    event.respondWith(fetch(event.request));
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then(cached => {
          if (cached) return cached;
          if (event.request.destination === 'document') {
            return new Response(`
              <!DOCTYPE html>
              <html>
              <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <title>Echo — Offline</title>
                <style>
                  body { background:#000; color:#fff; font-family:sans-serif;
                    display:flex; align-items:center; justify-content:center;
                    height:100vh; margin:0; text-align:center; padding:24px; }
                  h1 { font-size:28px; font-weight:300; letter-spacing:-1px; margin-bottom:12px; }
                  p { font-size:13px; color:#666; line-height:1.6; }
                  .dot { width:8px; height:8px; background:#ef4444; border-radius:50%;
                    display:inline-block; margin-bottom:24px; }
                </style>
              </head>
              <body>
                <div>
                  <div class="dot"></div>
                  <h1>Echo is offline.</h1>
                  <p>No connection detected.<br>Echo is still running on the server — check back when you're online.</p>
                </div>
              </body>
              </html>
            `, { headers: { 'Content-Type': 'text/html' } });
          }
        })
      )
  );
});