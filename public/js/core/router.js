// Routeur à base de « # » (fonctionne sur n'importe quel hébergement statique, y compris hors-ligne).
// Chaque écran est un module chargé À LA DEMANDE (import dynamique) : démarrage rapide, peu de JS au départ.
//
// Un écran exporte par défaut : async (ctx) => ({ el: HTMLElement, destroy?: () => void })

import { replaceChildren } from './dom.js';
import { netBusy } from './busy.js';
import { loadingView } from '../ui/spinner.js';

const ROUTES = [
  { path: '/login', load: () => import('../screens/login.js'), public: true },
  { path: '/signup', load: () => import('../screens/signup.js'), public: true },
  { path: '/forgot', load: () => import('../screens/forgot.js'), public: true },
  { path: '/reset-password', load: () => import('../screens/password.js') },
  { path: '/password', load: () => import('../screens/password.js') },
  { path: '/onboarding', load: () => import('../screens/onboarding.js') },
  { path: '/home', load: () => import('../screens/home.js'), tab: 'home' },
  { path: '/history', load: () => import('../screens/history.js'), tab: 'history' },
  { path: '/messages', load: () => import('../screens/messages.js'), tab: 'messages' },
  { path: '/profile', load: () => import('../screens/profile.js'), tab: 'profile' },
  { path: '/products', load: () => import('../screens/products.js') },
  { path: '/new', load: () => import('../screens/new-invoice.js') },
  { path: '/invoice/:id/edit', load: () => import('../screens/new-invoice.js') },
  { path: '/invoice/:id', load: () => import('../screens/invoice.js') },
  { path: '/chat/:id', load: () => import('../screens/chat.js') },
  { path: '/suspended', load: () => import('../screens/suspended.js') },
  { path: '/admin', load: () => import('../screens/admin.js'), admin: true },
  { path: '/admin/users', load: () => import('../screens/admin-users.js'), admin: true },
  { path: '/admin/design', load: () => import('../screens/admin-design.js'), admin: true },
  { path: '/admin/log', load: () => import('../screens/admin-log.js'), admin: true },
];

function compile(path) {
  const keys = [];
  const re = new RegExp(`^${path.replace(/:([a-z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
  return { re, keys };
}
const COMPILED = ROUTES.map((r) => ({ ...r, ...compile(r.path) }));

export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#/, '') || '/';
  const [pathname, search = ''] = raw.split('?');
  return { pathname: pathname || '/', query: Object.fromEntries(new URLSearchParams(search)) };
}

export function navigate(path, { replace = false } = {}) {
  const target = `#${path}`;
  if (location.hash === target) { window.dispatchEvent(new HashChangeEvent('hashchange')); return; }
  if (replace) location.replace(target);
  else location.hash = target;
}

export function back(fallback = '/home') {
  if (history.length > 1 && document.referrer !== undefined && window.__navDepth > 0) history.back();
  else navigate(fallback, { replace: true });
}

let current = null;
let seq = 0;
let hooks = { guard: () => null, onRoute: () => {}, container: null };

export function configureRouter(h) { hooks = { ...hooks, ...h }; }

export async function render() {
  const my = ++seq;
  const { pathname, query } = parseHash();
  let route = null;
  let params = {};
  for (const r of COMPILED) {
    const m = r.re.exec(pathname);
    if (m) { route = r; params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])); break; }
  }
  const redirect = hooks.guard(route);
  if (redirect) { navigate(redirect, { replace: true }); return; }
  if (!route) { navigate('/home', { replace: true }); return; }

  hooks.onRoute(route);
  // Navigation lente : le voyant « connexion lente » apparaît après 1 s ; si l'écran est encore vide
  // (premier affichage), un grand cercle de chargement apparaît après 250 ms au lieu d'un écran blanc.
  netBusy.begin();
  const loader = setTimeout(() => { if (my === seq && hooks.container && !hooks.container.hasChildNodes()) replaceChildren(hooks.container, loadingView()); }, 250);
  try {
    const mod = await route.load();
    if (my !== seq) return; // une navigation plus récente a pris le relais
    const screen = await mod.default({ params, query, navigate, back });
    if (my !== seq) { screen.destroy?.(); return; }
    current?.destroy?.();
    current = screen;
    replaceChildren(hooks.container, screen.el);
    window.scrollTo(0, 0);
  } catch (e) {
    if (my !== seq) return;
    console.error(e);
    const { errorScreen } = await import('../ui/error-screen.js');
    current?.destroy?.();
    current = null;
    replaceChildren(hooks.container, errorScreen(e, () => render()));
  } finally {
    clearTimeout(loader);
    netBusy.end();
  }
}

export function startRouter() {
  window.__navDepth = 0;
  window.addEventListener('hashchange', () => { window.__navDepth += 1; render(); });
  render();
}
