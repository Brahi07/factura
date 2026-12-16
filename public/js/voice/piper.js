// Client du service ECHO PIPER (Piper TTS sur Render) : synthèse WAV, cache local, reprise sur panne.
// Principes :
//  - AUCUNE clé secrète ici ; le service ne reçoit que le texte à lire (jamais de jeton de compte) ;
//  - cache audio sur l'appareil (Cache API) : même texte + même voix = aucun nouvel appel réseau ;
//  - disjoncteur : après des échecs répétés, on bascule sur la voix de l'appareil pendant quelques minutes ;
//  - on n'attend jamais indéfiniment : si le service « dort » (démarrage à froid Render), la phrase est lue
//    par la voix de l'appareil pendant que la synthèse continue en arrière-plan et alimente le cache.
import config from '../../config.js';

const CACHE_NAME = 'tts-audio-v1'; // sans préfixe « factura- » : le service worker purge ceux-là à chaque version
const MAX_CACHED = 80;
const MAX_TEXT = 400;
const MAX_REQ_PER_MIN = 30;

export const settings = {
  url: String(config.TTS_URL || '').replace(/\/+$/, ''),
  voice: config.TTS_VOICE || 'fr_FR-siwis-medium',
  waitMs: Number(config.TTS_WAIT_MS) || 6000,
  // Contrat de POST /synthesize non vérifié (dépôt ECHO PIPER inaccessible) : une seule fonction à adapter.
  buildBody: (text, voice) => ({ text, voice }),
};

const state = { failures: 0, openUntil: 0, stamps: [], mem: new Map(), inflight: new Map(), lastWarm: 0 };

export const isConfigured = () => !!settings.url;
export const isAvailable = () => isConfigured() && Date.now() >= state.openUntil;
export function resetForTests() { state.failures = 0; state.openUntil = 0; state.stamps = []; state.mem.clear(); state.inflight.clear(); state.lastWarm = 0; }

function recordFailure() {
  state.failures += 1;
  if (state.failures >= 3) { state.openUntil = Date.now() + 120000; state.failures = 0; }
}
const recordSuccess = () => { state.failures = 0; state.openUntil = 0; };

function underRateLimit() {
  const now = Date.now();
  state.stamps = state.stamps.filter((t) => now - t < 60000);
  if (state.stamps.length >= MAX_REQ_PER_MIN) return false;
  state.stamps.push(now);
  return true;
}

async function keyFor(text) {
  const raw = `${settings.voice}|${text}`;
  try {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
  } catch {
    let h = 5381; for (let i = 0; i < raw.length; i += 1) h = ((h * 33) ^ raw.charCodeAt(i)) >>> 0;
    return `h${h.toString(16)}-${raw.length}`;
  }
}
const cacheReq = (k) => new Request(`/__tts/${k}`);
async function cacheGet(k) {
  try { const c = await caches.open(CACHE_NAME); const r = await c.match(cacheReq(k)); return r ? await r.blob() : null; } catch { return null; }
}
async function cachePut(k, blob) {
  try {
    const c = await caches.open(CACHE_NAME);
    await c.put(cacheReq(k), new Response(blob, { headers: { 'Content-Type': 'audio/wav' } }));
    const keys = await c.keys();
    for (let i = 0; i < keys.length - MAX_CACHED; i += 1) await c.delete(keys[i]);
  } catch { /* cache indisponible : sans conséquence */ }
}
/** À appeler à la déconnexion : l'audio peut contenir des informations de facture. */
export async function clearAudioCache() {
  state.mem.clear();
  try { await caches.delete(CACHE_NAME); } catch { /* ignore */ }
}

async function fetchWav(text) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 70000); // démarrage à froid possible : on laisse finir en arrière-plan
  try {
    const res = await fetch(`${settings.url}/synthesize`, {
      method: 'POST', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'audio/wav, audio/*' },
      body: JSON.stringify(settings.buildBody(text, settings.voice)),
    });
    if (!res.ok) throw new Error(`tts_http_${res.status}`);
    const blob = await res.blob();
    if (!blob.size || blob.size < 200) throw new Error('tts_empty');
    return blob;
  } finally { clearTimeout(timer); }
}

function ensure(text) {
  const t = String(text || '').slice(0, MAX_TEXT);
  const p = (async () => {
    const k = await keyFor(t);
    if (state.mem.has(k)) return state.mem.get(k);
    const cached = await cacheGet(k);
    if (cached) { remember(k, cached); return cached; }
    if (!underRateLimit()) throw new Error('tts_rate_limited');
    const blob = await fetchWav(t);
    remember(k, blob);
    cachePut(k, blob);
    recordSuccess();
    return blob;
  })();
  p.catch((e) => { if (e?.message !== 'tts_rate_limited') recordFailure(); });
  return p;
}
function remember(k, blob) {
  state.mem.set(k, blob);
  if (state.mem.size > 12) state.mem.delete(state.mem.keys().next().value);
}

/** Renvoie le WAV, ou null si le service est trop lent / indisponible (l'appelant bascule alors sur la voix de l'appareil). */
export function get(text, { waitMs = settings.waitMs } = {}) {
  if (!isAvailable() || !text) return Promise.resolve(null);
  let p = state.inflight.get(text);
  if (!p) {
    p = ensure(text);
    state.inflight.set(text, p);
    const clear = () => state.inflight.delete(text);
    p.then(clear, clear);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), waitMs);
    p.then((b) => { clearTimeout(timer); resolve(b); }, () => { clearTimeout(timer); resolve(null); });
  });
}
/** Prépare la phrase suivante pendant que la courante est lue. */
export function prefetch(text) { if (isAvailable() && text) get(text, { waitMs: 0 }); }

/** Réveille le service (Render gratuit s'endort) — au plus une fois toutes les 10 minutes. */
export function warmUp() {
  if (!isConfigured() || typeof fetch !== 'function' || Date.now() - state.lastWarm < 600000) return;
  state.lastWarm = Date.now();
  fetch(`${settings.url}/health`, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => {});
}
