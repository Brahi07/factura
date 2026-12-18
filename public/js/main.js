// Point d'entrée : service worker, session, profil, services de fond, routeur.
import { $, h } from './core/dom.js';
import { store } from './core/store.js';
import { toast } from './core/toast.js';
import { configureRouter, startRouter, navigate, parseHash } from './core/router.js';
import { isConfigured, currentSession, onSignedOut, handleAuthRedirect } from './services/auth.js';
import * as api from './services/api.js';
import * as kv from './services/kv.js';
import { startOutboxSync, refreshPending } from './services/outbox.js';
import { startAnalytics } from './services/analytics.js';
import { isPinEnabled, removePin } from './services/pin.js';
import { clearCorrections } from './services/corrections.js';
import { loadProducts, resetProducts } from './services/products.js';
import { tabbar } from './ui/components.js';
import { startTheme, getPreview, setPreview } from './services/theme.js';
import { messageFor } from './core/errors.js';
import { clearAudioCache, setCacheOwner } from './voice/piper.js';
import { mountNetIndicator } from './ui/spinner.js';

const view = $('#view');
const app = $('#app');
let lastUid = null;
let servicesStarted = false;
let tabs;

// ---------- Rapport d'erreurs côté client (alimente le tableau de bord admin) ----------
let errCount = 0;
function reportError(message, source) {
  if (!store.get('session') || !navigator.onLine || errCount >= 5) return;
  errCount += 1;
  api.reportClientError(String(message || 'erreur').slice(0, 300), String(source || '').slice(0, 120)).catch(() => {});
}
window.addEventListener('error', (e) => reportError(e.message, `${(e.filename || '').split('/').pop()}:${e.lineno || 0}`));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason?.message || e.reason, 'promise'));

// ---------- Service worker (hors-ligne + installation) ----------
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // Trusted Types : seule l'URL './sw.js' est autorisée pour le worker.
  const policy = window.trustedTypes?.createPolicy('factura-sw', {
    createScriptURL: (u) => { if (u !== './sw.js') throw new Error('URL de worker refusée'); return u; },
  });
  const url = policy ? policy.createScriptURL('./sw.js') : './sw.js';
  navigator.serviceWorker.register(url).then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          toast('Nouvelle version disponible', { duration: 0, action: { label: 'Actualiser', onClick: () => w.postMessage('SKIP_WAITING') } });
        }
      });
    });
  }).catch(() => {});
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
}

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); store.set('installPrompt', e); });
window.addEventListener('appinstalled', () => store.set('installPrompt', null));

// ---------- Hors-ligne ----------
function setupOfflineBar() {
  const bar = $('#offline');
  const sync = () => {
    store.set('online', navigator.onLine);
    bar.hidden = navigator.onLine;
    bar.textContent = 'Hors connexion — vos factures seront envoyées au retour du réseau.';
  };
  window.addEventListener('online', sync);
  window.addEventListener('offline', sync);
  sync();
}

// ---------- Profil ----------
export async function loadProfile() {
  const s = currentSession();
  if (!s) return null;
  try {
    const p = await api.getProfile(s.user.id);
    if (p) { store.set('profile', p); await kv.set('profile', p); return p; }
  } catch (e) {
    if (!e.network && e.status !== 0 && e.status < 500) throw e;
  }
  const cached = await kv.get('profile');
  if (cached && cached.id === s.user.id) { store.set('profile', cached); return cached; }
  return null;
}

// ---------- Messages non lus ----------
let unreadTimer;
let lastPoll = 0;
async function pollUnread() {
  if (!store.get('session') || document.visibilityState !== 'visible' || !navigator.onLine) return;
  if (Date.now() - lastPoll < 15000) return; // évite les rafales (retour sur l'onglet, ouverture de l'écran Messages…)
  lastPoll = Date.now();
  try {
    const rows = await api.myConversations({ quiet: true });
    store.set('unread', rows.reduce((n, r) => n + Number(r.unread || 0), 0));
  } catch { /* silencieux */ }
}

async function afterLogin() {
  setCacheOwner(store.get('session')?.user?.id); // le cache audio appartient à CE compte uniquement
  const s = currentSession();
  if (!s) return;
  lastUid = s.user.id;
  // Garde-fou : jamais de données en cache d'un autre utilisateur (ex. stockage de session vidé sans déconnexion).
  try {
    const owner = await kv.get('cache-owner');
    if (owner && owner !== s.user.id) { await kv.clearAll(); store.set('profile', null); }
    if (owner !== s.user.id) await kv.set('cache-owner', s.user.id);
  } catch { /* stockage indisponible */ }
  // Démarrage rapide : si le profil est déjà enregistré sur l'appareil (même utilisateur), on affiche tout de suite
  // et on le rafraîchit en arrière-plan ; sinon (première connexion) on attend le serveur.
  let cachedProfile = null;
  try { const c = await kv.get('profile'); if (c && c.id === s.user.id) cachedProfile = c; } catch { /* stockage indisponible */ }
  if (cachedProfile) {
    store.set('profile', cachedProfile);
    const was = { suspended: !!cachedProfile.suspended_at, onboarded: !!cachedProfile.onboarded };
    loadProfile().then((p) => {
      if (p && (!!p.suspended_at !== was.suspended || !!p.onboarded !== was.onboarded)) navigate(parseHash().pathname || '/home', { replace: true }); // le garde-fou réévalue l'écran
    }).catch(() => {});
  } else {
    try { await loadProfile(); } catch (e) { toast(messageFor(e), { type: 'error' }); }
  }
  if (store.get('profile')?.suspended_at) return; // compte suspendu : aucun service de fond
  if (!servicesStarted) {
    servicesStarted = true;
    startOutboxSync();
    startAnalytics();
    unreadTimer = setInterval(pollUnread, 45000);
    document.addEventListener('visibilitychange', pollUnread);
  }
  loadProducts(s.user.id).catch(() => {}); // mémoire personnelle des produits (n'empêche rien si elle échoue)
  pollUnread();
}

onSignedOut(async () => {
  const uid = lastUid;
  lastUid = null; // une reconnexion du même utilisateur doit relancer le chargement du profil et la redirection
  await kv.clearAll();
  resetProducts();
  clearAudioCache();
  removePin();
  if (uid) clearCorrections(uid);
  store.set('profile', null);
  store.set('pending', 0);
  store.set('unread', 0);
  navigate('/login', { replace: true });
});

// ---------- Verrouillage par code PIN ----------
let hiddenAt = 0;
async function lockNow() {
  if (!store.get('session') || !isPinEnabled() || store.get('locked')) return;
  store.set('locked', true);
  const { showLock } = await import('./screens/lock.js');
  showLock(() => store.set('locked', false));
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 60000) lockNow();
});

// ---------- Écran de configuration manquante ----------
function renderSetup() {
  view.replaceChildren(h('main', { class: 'screen no-nav setup' },
    h('div', { class: 'logo small' }, 'FACTURA'),
    h('h1', { style: { marginTop: '24px' } }, 'Configuration requise'),
    h('p', { class: 'hint' }, 'Le serveur n’est pas encore relié. Ouvrez le fichier ', h('code', null, 'public/config.js'), ' et renseignez :'),
    h('ol', null,
      h('li', null, h('code', null, 'SUPABASE_URL'), ' — l’adresse de votre projet Supabase'),
      h('li', null, h('code', null, 'SUPABASE_ANON_KEY'), ' — la clé publique « anon »'),
      h('li', null, 'Exécutez ', h('code', null, 'supabase/migrations/0001_init.sql'), ' dans l’éditeur SQL de Supabase.')),
    h('p', { class: 'hint', style: { marginTop: '16px' } }, 'Le guide complet est dans README.md.')));
}

// ---------- Préchargement discret des écrans les plus utilisés (fichiers déjà en cache : instantané ensuite) ----------
function prefetchLikelyScreens() {
  if (!store.get('session') || navigator.connection?.saveData) return;
  const idle = window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 5000 }) : (f) => setTimeout(f, 3000);
  idle(() => {
    import('./screens/new-invoice.js').catch(() => {});
    import('./screens/history.js').catch(() => {});
    import('./screens/messages.js').catch(() => {});
  });
}

// ---------- Démarrage ----------
async function boot() {
  registerServiceWorker();
  if (!isConfigured()) { renderSetup(); return; }
  setupOfflineBar();
  mountNetIndicator();
  startTheme();
  if (getPreview()) {
    const bar = h('div', { class: 'preview-bar', id: 'preview-bar' }, 'Aperçu non publié ', h('button', { class: 'btn small', type: 'button', id: 'btn-exit-preview', onClick: () => { setPreview(null); bar.remove(); } }, 'Quitter l’aperçu'));
    document.body.append(bar);
  }

  // Retour après clic sur le lien reçu par e-mail : à traiter AVANT le routeur (qui renverrait vers /login).
  const link = await handleAuthRedirect();
  if (link.error) store.set('authError', link.error);

  tabs = tabbar();
  tabs.hidden = true;
  app.append(tabs);

  configureRouter({
    container: view,
    guard(route) {
      const s = store.get('session');
      const p = store.get('profile');
      if (!route) return s ? '/home' : '/login';
      if (s && store.get('recovery')) return route.path === '/reset-password' ? null : '/reset-password'; // mot de passe à définir d'abord
      if (route.public) return s ? '/home' : null;
      if (!s) return '/login';
      if (p?.suspended_at) return route.path === '/suspended' ? null : '/suspended';
      if (route.path === '/suspended') return '/home';
      if (route.path === '/reset-password') return '/home';
      if (p && !p.onboarded && route.path !== '/onboarding') return '/onboarding';
      if (p?.onboarded && route.path === '/onboarding') return '/home';
      return null;
    },
    onRoute(route) {
      tabs.hidden = !route.tab || !!store.get('profile')?.suspended_at;
      if (route.tab) tabs.setActive(route.tab);
    },
  });

  store.on('session', (s) => {
    if (s && s.user.id !== lastUid) afterLogin().then(() => navigate('/home', { replace: true }));
  });

  if (currentSession()) {
    await afterLogin();
    if (isPinEnabled()) await lockNow();
  } else {
    refreshPending();
  }
  startRouter();
  prefetchLikelyScreens();
  if (link.handled && !link.error && (link.type === 'signup' || link.type === 'email')) toast('Adresse email vérifiée. Bienvenue !', { type: 'success' });
}

boot();
