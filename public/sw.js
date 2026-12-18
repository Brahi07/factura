/* FACTURA — service worker : démarrage instantané et fonctionnement hors-ligne.
 * La liste PRECACHE et VERSION sont générées par `node tools/build.mjs` (à relancer avant chaque déploiement).
 * Règles de sécurité :
 *  - on ne met JAMAIS en cache les appels à l'API (données privées) : uniquement les fichiers de l'application ;
 *  - seules les requêtes GET de même origine sont interceptées. */

// BUILD:START
const VERSION = '8cc44ba7f253';
const PRECACHE = [
  "./",
  "assets/icons/apple-touch-icon.png",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/icon.svg",
  "css/base.css",
  "css/screens.css",
  "js/core/busy.js",
  "js/core/dom.js",
  "js/core/errors.js",
  "js/core/format.js",
  "js/core/icons.js",
  "js/core/invoice-math.js",
  "js/core/router.js",
  "js/core/store.js",
  "js/core/toast.js",
  "js/main.js",
  "js/screens/admin-design.js",
  "js/screens/admin-log.js",
  "js/screens/admin-users.js",
  "js/screens/admin.js",
  "js/screens/chat.js",
  "js/screens/forgot.js",
  "js/screens/history.js",
  "js/screens/home.js",
  "js/screens/invoice.js",
  "js/screens/lock.js",
  "js/screens/login.js",
  "js/screens/messages.js",
  "js/screens/new-invoice.js",
  "js/screens/onboarding.js",
  "js/screens/password.js",
  "js/screens/products.js",
  "js/screens/profile.js",
  "js/screens/signup.js",
  "js/screens/suspended.js",
  "js/services/analytics.js",
  "js/services/api.js",
  "js/services/auth.js",
  "js/services/corrections.js",
  "js/services/http.js",
  "js/services/kv.js",
  "js/services/outbox.js",
  "js/services/pin.js",
  "js/services/products.js",
  "js/services/theme.js",
  "js/ui/admin-shell.js",
  "js/ui/auth-form.js",
  "js/ui/components.js",
  "js/ui/contact-picker.js",
  "js/ui/danger.js",
  "js/ui/error-screen.js",
  "js/ui/files.js",
  "js/ui/invoice-card.js",
  "js/ui/invoice-image.js",
  "js/ui/invoice-pdf.js",
  "js/ui/listen-controls.js",
  "js/ui/speed-control.js",
  "js/ui/spinner.js",
  "js/voice/assistant.js",
  "js/voice/commands.js",
  "js/voice/draft-ops.js",
  "js/voice/lang/fr.js",
  "js/voice/lang/index.js",
  "js/voice/names.js",
  "js/voice/numbers-fr.js",
  "js/voice/parse-dictation.js",
  "js/voice/piper.js",
  "js/voice/prefs.js",
  "js/voice/product-match.js",
  "js/voice/product-memory.js",
  "js/voice/recognizer.js",
  "js/voice/recorder.js",
  "js/voice/speak.js",
  "js/voice/tts-text.js",
  "manifest.webmanifest"
];
// BUILD:END

const CACHE = `factura-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('factura-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => { if (event.data === 'SKIP_WAITING') self.skipWaiting(); });

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Configuration : toujours la dernière version si le réseau répond
  if (url.pathname.endsWith('/config.js')) {
    event.respondWith(fetch(req).catch(() => caches.match(req)));
    return;
  }

  // Navigation : l'application (index.html) depuis le cache, mise à jour en arrière-plan
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match('./', { ignoreSearch: true });
      const refresh = fetch(req).then((res) => { if (res.ok) cache.put('./', res.clone()); return res; }).catch(() => null);
      return cached || (await refresh) || Response.error();
    })());
    return;
  }

  // Fichiers statiques versionnés : cache d'abord
  event.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') (await caches.open(CACHE)).put(req, res.clone());
      return res;
    } catch {
      return Response.error();
    }
  })());
});
