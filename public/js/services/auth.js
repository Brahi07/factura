// Authentification par e-mail + mot de passe (Supabase Auth, API GoTrue appelée directement par fetch).
//   - Inscription : nom, e-mail, mot de passe -> e-mail de vérification envoyé UNE SEULE FOIS -> clic -> compte actif.
//   - Connexion : e-mail + mot de passe (aucun e-mail envoyé). Compte non vérifié : accès refusé.
//   - Session : jeton de rafraîchissement à rotation, conservée dans l'appareil jusqu'à la déconnexion volontaire.
//   - Mot de passe oublié : e-mail de réinitialisation -> lien -> nouveau mot de passe.
// Équivalences avec supabase-js : getSession() = currentSession() ; onAuthStateChange = store.on('session', …) ;
// signUp / signInWithPassword / resetPasswordForEmail / updateUser = signUp / signIn / requestPasswordReset / updatePassword.
// Pas de bibliothèque tierce : moins de code chargé, moins de surface d'attaque (chaîne d'approvisionnement).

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
    return s && s.access_token && s.refresh_token && s.user?.id && s.user.confirmed !== false ? s : null;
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

const isConfirmed = (u) => !!(u && (u.email_confirmed_at || u.confirmed_at));

function normalize(json) {
  const expiresAt = json.expires_at || Math.floor(Date.now() / 1000) + (json.expires_in || 3600);
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: expiresAt,
    user: { id: json.user.id, email: json.user.email, confirmed: isConfirmed(json.user) },
  };
}

// ---------- Adresse de retour des e-mails ----------
/** URL où Supabase renvoie l'utilisateur après le clic. Configurable ; par défaut : l'adresse de l'application. */
export function redirectUrl() {
  const configured = String(config.AUTH_REDIRECT_URL || '').trim();
  if (configured) return configured;
  return `${location.origin}${location.pathname}`;
}
const withRedirect = (path) => `${path}${path.includes('?') ? '&' : '?'}redirect_to=${encodeURIComponent(redirectUrl())}`;

// ---------- Règles de mot de passe ----------
export const PASSWORD_MIN = 8;
/** Renvoie un message d'erreur, ou null si le mot de passe est acceptable. */
export function checkPassword(password, email = '') {
  if (password.length < PASSWORD_MIN) return `Le mot de passe doit contenir au moins ${PASSWORD_MIN} caractères.`;
  if (password.length > 72) return 'Le mot de passe est trop long (72 caractères maximum).';
  if (/^(.)\1+$/.test(password) || !/[a-zA-Z]/.test(password) || !/\d/.test(password)) return 'Utilisez des lettres et au moins un chiffre.';
  const local = email.split('@')[0].toLowerCase();
  if (local.length >= 4 && password.toLowerCase().includes(local)) return 'Le mot de passe ne doit pas contenir votre adresse email.';
  return null;
}

// ---------- Inscription ----------
/**
 * Crée le compte : Supabase envoie l'e-mail de vérification. Aucune session n'est ouverte avant le clic sur le lien.
 * Le nom complet est transmis dans les métadonnées ; un déclencheur SQL (0002) le copie dans le profil.
 * Si l'adresse a déjà un compte, Supabase répond comme pour une nouvelle inscription (pas de doublon, pas de fuite).
 */
export async function signUp({ fullName, email, password }) {
  const json = await authFetch(withRedirect('/signup'), {
    body: { email: email.trim().toLowerCase(), password, data: { full_name: fullName.trim() } },
  });
  if (json?.access_token) {
    // Le serveur a ouvert une session sans vérifier l'e-mail : « Confirm email » est désactivé dans Supabase.
    try { await authFetch('/logout', { token: json.access_token }); } catch { /* best effort */ }
    throw new ApiError('verification_disabled', { code: 'verification_disabled' });
  }
}

/** Renvoie l'e-mail de vérification d'une inscription. */
export async function resendVerification(email) {
  await authFetch(withRedirect('/resend'), { body: { type: 'signup', email: email.trim().toLowerCase() } });
}

// ---------- Connexion ----------
export async function signIn(email, password) {
  const json = await authFetch('/token?grant_type=password', { body: { email: email.trim().toLowerCase(), password } });
  if (!isConfirmed(json.user)) throw new ApiError('email_not_confirmed', { status: 400, code: 'email_not_confirmed' });
  setSession(normalize(json));
  return session;
}

// ---------- Mot de passe oublié / nouveau mot de passe ----------
const RECOVERY_KEY = 'factura.recovery';
export const isRecovery = () => { try { return sessionStorage.getItem(RECOVERY_KEY) === '1'; } catch { return false; } };
function setRecovery(on) {
  try { if (on) sessionStorage.setItem(RECOVERY_KEY, '1'); else sessionStorage.removeItem(RECOVERY_KEY); } catch { /* ignore */ }
  store.set('recovery', on);
}
store.set('recovery', isRecovery());
export const endRecovery = () => setRecovery(false);

/** Envoie l'e-mail de réinitialisation. Supabase répond pareil que le compte existe ou non. */
export async function requestPasswordReset(email) {
  await authFetch(withRedirect('/recover'), { body: { email: email.trim().toLowerCase() } });
}

/** Définit le mot de passe du compte connecté (réinitialisation, ou ancien utilisateur qui n'en avait pas). */
export async function updatePassword(password) {
  const token = await getAccessToken();
  if (!token) throw new ApiError('session_expired', { status: 401 });
  await authFetch('/user', { method: 'PUT', body: { password }, token });
}

// ---------- Retour après clic sur le lien ----------
const LINK_ERRORS = {
  otp_expired: 'Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau (« Mot de passe oublié » ou « Renvoyer l’e-mail de vérification »).',
  access_denied: 'Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau (« Mot de passe oublié » ou « Renvoyer l’e-mail de vérification »).',
  flow_state_expired: 'Ce lien a expiré. Demandez-en un nouveau.',
  flow_state_not_found: 'Ce lien n’est plus valable. Demandez-en un nouveau.',
  bad_code_verifier: 'Ouvrez le lien dans le navigateur où vous avez demandé la connexion, ou demandez-en un nouveau.',
};
const GENERIC_LINK_ERROR = 'Ce lien est invalide ou a expiré. Demandez-en un nouveau.';

function parseParams(raw) {
  return new URLSearchParams(String(raw || '').replace(/^[#?]/, ''));
}

/** Retire les jetons de la barre d'adresse (historique, partage, captures d'écran). */
const recoveryTarget = (type) => (type === 'recovery' ? '/reset-password' : '/home');
function cleanUrl(target = '/home') {
  try { history.replaceState(null, '', `${location.pathname}#${target}`); } catch { /* ignore */ }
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
      if (!isConfirmed(user)) throw new ApiError('email_not_confirmed', { status: 400, code: 'email_not_confirmed' });
      setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_at: Number(hash.get('expires_at')) || Math.floor(Date.now() / 1000) + expiresIn,
        user: { id: user.id, email: user.email, confirmed: true },
      });
      if (hash.get('type') === 'recovery') setRecovery(true);
      cleanUrl(recoveryTarget(hash.get('type')));
      return { handled: true, type: hash.get('type') || '' };
    }

    if (tokenHash) {
      const type = query.get('type') || hash.get('type') || 'magiclink';
      const json = await authFetch('/verify', { body: { token_hash: tokenHash, type } });
      setSession(normalize(json));
      if (type === 'recovery') setRecovery(true);
      cleanUrl(recoveryTarget(type));
      return { handled: true, type };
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
  setRecovery(false);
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
