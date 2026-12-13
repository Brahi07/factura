// Authentification « à la WhatsApp », mais avec l'EMAIL au lieu du SMS :
//   1. l'utilisateur saisit son email ; 2. il reçoit un lien de confirmation ; 3. il clique dessus ;
//   4. l'appareil reste connecté (jeton de rafraîchissement à rotation) jusqu'à la déconnexion.
// Aucun mot de passe : rien à voler, rien à deviner, rien à réutiliser.
//
// Implémentation directe de l'API GoTrue de Supabase (fetch), sans bibliothèque tierce -> moins de code
// chargé, moins de surface d'attaque (chaîne d'approvisionnement), démarrage plus rapide.

import config from '../../config.js';
import { ApiError } from '../core/errors.js';
import { store } from '../core/store.js';

const KEY = 'factura.session.v1';
const BASE = () => config.SUPABASE_URL.replace(/\/$/, '');
const signedOutHandlers = new Set();

export const isConfigured = () => /^https:\/\/.+/.test(config.SUPABASE_URL || '') && !!config.SUPABASE_ANON_KEY;

function readStored() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    return s && s.access_token && s.refresh_token && s.user?.id ? s : null;
  } catch { return null; }
}

function writeStored(s) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch { /* stockage indisponible (navigation privée) : la session reste en mémoire */ }
}

let session = readStored();
store.set('session', session);

export const currentSession = () => session;
export const currentUser = () => session?.user || null;

function setSession(s) {
  session = s;
  writeStored(s);
  store.set('session', s);
}

async function authFetch(path, { method = 'POST', body, token } = {}) {
  let res;
  try {
    res = await fetch(`${BASE()}/auth/v1${path}`, {
      method,
      headers: {
        apikey: config.SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token || config.SUPABASE_ANON_KEY}`,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ApiError('network', { network: true });
  }
  let json = null;
  try { json = await res.json(); } catch { /* corps vide */ }
  if (!res.ok) {
    const code = json?.error_code || json?.code || json?.error || '';
    throw new ApiError(json?.msg || json?.message || json?.error_description || 'auth_error', { status: res.status, code: String(code) });
  }
  return json;
}

function normalize(json) {
  const expiresAt = json.expires_at || Math.floor(Date.now() / 1000) + (json.expires_in || 3600);
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: expiresAt,
    user: { id: json.user.id, email: json.user.email },
  };
}

// ---------- Connexion par lien de confirmation (e-mail) ----------
// Nouvel utilisateur : inscription Supabase avec confirmation par e-mail (« Confirm signup »).
// Utilisateur existant : lien magique (« Magic Link »). Aucun code à saisir, aucun mot de passe à retenir.
// La confirmation d'e-mail reste TOUJOURS activée côté Supabase.

/** URL où Supabase renvoie l'utilisateur après le clic. Configurable ; par défaut : l'adresse de l'application. */
export function redirectUrl() {
  const configured = String(config.AUTH_REDIRECT_URL || '').trim();
  if (configured) return configured;
  return `${location.origin}${location.pathname}`;
}

/** Mot de passe aléatoire jetable : exigé par l'API d'inscription, jamais affiché ni stocké, donc inutilisable. */
function throwawaySecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, 'x');
}

const withRedirect = (path) => `${path}${path.includes('?') ? '&' : '?'}redirect_to=${encodeURIComponent(redirectUrl())}`;

const isUnknownUser = (e) => e.code === 'otp_disabled' || e.code === 'user_not_found' || /signups? not allowed/i.test(e.message || '');

/**
 * Envoie le lien de connexion. Renvoie le mode utilisé : 'magiclink' (compte existant) ou 'signup' (nouveau compte).
 */
export async function sendLink(email) {
  const clean = email.trim().toLowerCase();
  try {
    await authFetch(withRedirect('/otp'), { body: { email: clean, create_user: false } });
    return 'magiclink';
  } catch (e) {
    if (!isUnknownUser(e)) throw e;
  }
  await authFetch(withRedirect('/signup'), { body: { email: clean, password: throwawaySecret() } });
  return 'signup';
}

/** Renvoie le lien, selon le mode de la première demande. */
export async function resendLink(email, mode) {
  const clean = email.trim().toLowerCase();
  if (mode === 'signup') {
    try {
      await authFetch(withRedirect('/resend'), { body: { type: 'signup', email: clean } });
      return 'signup';
    } catch (e) {
      // Le compte a pu être confirmé entre-temps : on bascule sur le lien magique.
      if (e.network || e.status === 429 || e.status >= 500) throw e;
    }
  }
  return sendLink(clean);
}

// ---------- Retour après clic sur le lien ----------
const LINK_ERRORS = {
  otp_expired: 'Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau.',
  access_denied: 'Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau.',
  flow_state_expired: 'Ce lien a expiré. Demandez-en un nouveau.',
  flow_state_not_found: 'Ce lien n’est plus valable. Demandez-en un nouveau.',
  bad_code_verifier: 'Ouvrez le lien dans le navigateur où vous avez demandé la connexion, ou demandez-en un nouveau.',
};
const GENERIC_LINK_ERROR = 'Ce lien est invalide ou a expiré. Demandez-en un nouveau.';

function parseParams(raw) {
  return new URLSearchParams(String(raw || '').replace(/^[#?]/, ''));
}

/** Retire les jetons de la barre d'adresse (historique, partage, captures d'écran). */
function cleanUrl() {
  try { history.replaceState(null, '', `${location.pathname}#/home`); } catch { /* ignore */ }
}

/**
 * À appeler au démarrage, AVANT le routeur. Détecte et traite le retour de Supabase après un clic sur le lien :
 *  - jetons dans le fragment (#access_token=…&refresh_token=…) : flux implicite (par défaut) ;
 *  - ?token_hash=…&type=… : modèle d'e-mail personnalisé ;
 *  - #error=… / ?error=… : lien expiré, déjà utilisé ou invalide.
 * Renvoie { handled: false } si l'URL ne contient rien d'authentification, sinon { handled: true, error?: string }.
 */
export async function handleAuthRedirect() {
  const hash = parseParams(location.hash.startsWith('#/') ? '' : location.hash);
  const query = parseParams(location.search);
  const pick = (k) => hash.get(k) ?? query.get(k);

  const errCode = pick('error_code') || pick('error');
  const accessToken = hash.get('access_token');
  const tokenHash = query.get('token_hash') || hash.get('token_hash');
  const hasCode = query.has('code');

  if (!errCode && !accessToken && !tokenHash && !hasCode) return { handled: false };

  try {
    if (errCode) {
      cleanUrl();
      return { handled: true, error: LINK_ERRORS[errCode] || LINK_ERRORS[pick('error')] || GENERIC_LINK_ERROR };
    }

    if (accessToken) {
      const refreshToken = hash.get('refresh_token');
      if (!refreshToken) throw new ApiError('invalid_link', { status: 400 });
      // On ne fait jamais confiance au fragment : le serveur valide le jeton et renvoie l'utilisateur.
      const user = await authFetch('/user', { method: 'GET', token: accessToken });
      const expiresIn = Number(hash.get('expires_in')) || 3600;
      setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_at: Number(hash.get('expires_at')) || Math.floor(Date.now() / 1000) + expiresIn,
        user: { id: user.id, email: user.email },
      });
      cleanUrl();
      return { handled: true };
    }

    if (tokenHash) {
      const type = query.get('type') || hash.get('type') || 'magiclink';
      const json = await authFetch('/verify', { body: { token_hash: tokenHash, type } });
      setSession(normalize(json));
      cleanUrl();
      return { handled: true };
    }

    // ?code=… : flux PKCE, non utilisé par FACTURA (le lien doit s'ouvrir sur n'importe quel navigateur).
    cleanUrl();
    return { handled: true, error: LINK_ERRORS.bad_code_verifier };
  } catch (e) {
    cleanUrl();
    if (e.network) return { handled: true, error: 'Pas de connexion Internet. Rouvrez le lien quand le réseau revient.' };
    return { handled: true, error: LINK_ERRORS[e.code] || GENERIC_LINK_ERROR };
  }
}

let refreshing = null;

async function doRefresh() {
  const stored = readStored() || session;
  if (!stored) return null;
  // Un autre onglet a peut-être déjà rafraîchi
  if (stored.expires_at - 60 > Math.floor(Date.now() / 1000)) { setSession(stored); return stored; }
  try {
    const json = await authFetch('/token?grant_type=refresh_token', { body: { refresh_token: stored.refresh_token } });
    setSession(normalize(json));
    return session;
  } catch (e) {
    if (e.network || e.status >= 500) return stored; // hors-ligne : on garde la session, on réessaiera
    await clearLocalSession(); // jeton révoqué / expiré : déconnexion propre
    return null;
  }
}

/** Renvoie un jeton d'accès valide (rafraîchi si nécessaire), ou null. */
export async function getAccessToken({ force = false } = {}) {
  if (!session) return null;
  const needs = force || session.expires_at - 60 <= Math.floor(Date.now() / 1000);
  if (!needs) return session.access_token;
  if (!refreshing) {
    const run = () => doRefresh().finally(() => { refreshing = null; });
    refreshing = navigator.locks ? navigator.locks.request('factura-refresh', run) : run();
  }
  const s = await refreshing;
  return s?.access_token || null;
}

export function onSignedOut(fn) {
  signedOutHandlers.add(fn);
  return () => signedOutHandlers.delete(fn);
}

async function clearLocalSession() {
  setSession(null);
  for (const fn of signedOutHandlers) {
    try { await fn(); } catch { /* ignore */ }
  }
}

/** Déconnexion. `everywhere` révoque tous les appareils (comme « Se déconnecter de tous les appareils »). */
export async function signOut({ everywhere = false } = {}) {
  const token = session?.access_token;
  if (token) {
    try { await authFetch(`/logout?scope=${everywhere ? 'global' : 'local'}`, { token }); } catch { /* best effort */ }
  }
  await clearLocalSession();
}

// Synchronisation entre onglets : connexion / déconnexion visibles partout
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return;
  const s = readStored();
  session = s;
  store.set('session', s);
});
