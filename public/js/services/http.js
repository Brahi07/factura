// Client HTTP unique vers l'API Supabase (PostgREST + Storage).
//  - jeton d'accès rafraîchi automatiquement, une seule relance sur 401 ;
//  - délai maximal (15 s) ; relances avec backoff pour les lectures seulement ;
//  - erreurs normalisées (ApiError) avec le code court renvoyé par la base (ex. « rate_limited »).

import config from '../../config.js';
import { ApiError } from '../core/errors.js';
import { getAccessToken } from './auth.js';
import { netBusy } from '../core/busy.js';

const BASE = () => config.SUPABASE_URL.replace(/\/$/, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function parseError(res) {
  let json = null;
  try { json = await res.json(); } catch { /* ignore */ }
  const msg = String(json?.message || json?.error || json?.msg || '');
  // Nos fonctions SQL lèvent des codes courts (rate_limited, blocked…) dans « message »
  const short = /^[a-z_]{3,40}$/.test(msg) ? msg : '';
  return new ApiError(msg || `http_${res.status}`, { status: res.status, code: short || String(json?.code || json?.error_code || '') });
}

/**
 * @param {string} path  chemin commençant par /rest/v1/... ou /storage/v1/...
 * @param {{ method?: string, body?: any, headers?: Record<string,string>, prefer?: string, timeout?: number,
 *           signal?: AbortSignal, rawBody?: boolean, expect?: 'json'|'none' }} [o]
 */
async function doRequest(path, o = {}) {
  const method = o.method || 'GET';
  const idempotent = method === 'GET';
  const maxAttempts = idempotent ? 3 : 1;
  let lastErr;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let refreshed = false;
    for (;;) {
      const token = await getAccessToken({ force: refreshed });
      const headers = {
        apikey: config.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token || config.SUPABASE_ANON_KEY}`,
        ...(o.headers || {}),
      };
      if (o.prefer) headers.Prefer = o.prefer;
      let body;
      if (o.body !== undefined) {
        if (o.rawBody) body = o.body;
        else { body = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
      }
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), o.timeout || 15000);
      if (o.signal) o.signal.addEventListener('abort', () => ctrl.abort(), { once: true });

      let res;
      try {
        res = await fetch(`${BASE()}${path}`, { method, headers, body, signal: ctrl.signal });
      } catch (e) {
        clearTimeout(timer);
        if (o.signal?.aborted) throw new ApiError('aborted', { code: 'aborted' });
        lastErr = new ApiError('network', { network: true });
        break; // -> relance éventuelle (lectures)
      }
      clearTimeout(timer);

      if (res.status === 401 && !refreshed && token) { refreshed = true; continue; }
      if (!res.ok) throw await parseError(res);
      if (o.expect === 'none' || res.status === 204) return null;
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    }
    if (attempt < maxAttempts - 1) await sleep(400 * 2 ** attempt);
  }
  throw lastErr;
}

const inflight = new Map();
/**
 * Point d'entrée unique. Options utiles :
 *  - quiet : requête de fond (ne déclenche pas le voyant « connexion lente ») ;
 *  - dedupe : plusieurs appels identiques en même temps partagent UNE seule requête réseau (lectures seulement).
 */
export function request(path, o = {}) {
  const shareable = !o.signal && (o.dedupe || (!o.method || o.method === 'GET'));
  const key = shareable ? `${o.method || 'GET'} ${path} ${o.body === undefined ? '' : JSON.stringify(o.body)}` : null;
  const copy = (v) => (v == null ? v : structuredClone(v)); // chaque appelant reçoit SA copie (certains inversent/modifient les listes)
  if (key && inflight.has(key)) return inflight.get(key).then(copy);
  if (!o.quiet) netBusy.begin();
  const p = doRequest(path, o).finally(() => { if (!o.quiet) netBusy.end(); if (key) inflight.delete(key); });
  if (key) { inflight.set(key, p); return p.then(copy); }
  return p;
}

export const rest = (path, o) => request(`/rest/v1/${path}`, o);
export const rpc = (fn, args, o) => request(`/rest/v1/rpc/${fn}`, { method: 'POST', body: args || {}, ...o });
export const publicStorageUrl = (bucket, path) => `${BASE()}/storage/v1/object/public/${bucket}/${path}`;
export const storageBase = () => `${BASE()}/storage/v1`;
