// File d'attente hors-ligne des factures : une facture créée sans réseau est gardée sur l'appareil
// puis envoyée automatiquement au retour de la connexion. L'identifiant `client_id` rend l'envoi
// idempotent (jamais de doublon, même si l'envoi est répété ou fait depuis deux onglets).

import * as kv from './kv.js';
import { createInvoice } from './api.js';
import { store } from '../core/store.js';

const PREFIX = 'outbox:';
const listeners = new Set();
let flushing = false;

export const onOutboxChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((fn) => fn());

export async function listOutbox() {
  const rows = await kv.entries(PREFIX);
  return rows.map(([, v]) => v).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function refreshPending() {
  const items = await listOutbox();
  store.set('pending', items.length);
  return items;
}

export async function getOutboxItem(clientId) {
  return kv.get(PREFIX + clientId);
}

export async function enqueueInvoice(payload) {
  await kv.set(PREFIX + payload.client_id, { payload, created_at: new Date().toISOString(), status: 'pending', error: null });
  await refreshPending();
  emit();
}

export async function removeFromOutbox(clientId) {
  await kv.del(PREFIX + clientId);
  await refreshPending();
  emit();
}

/** Envoie tout ce qui attend. Renvoie le nombre de factures synchronisées. */
export async function flushOutbox() {
  if (flushing || !navigator.onLine) return 0;
  flushing = true;
  let sent = 0;
  try {
    const run = async () => {
      for (const item of await listOutbox()) {
        try {
          await createInvoice(item.payload);
          await kv.del(PREFIX + item.payload.client_id);
          sent += 1;
        } catch (e) {
          if (e.network || e.status >= 500 || e.status === 429) break; // on réessaiera plus tard
          // Refus définitif (données invalides…) : on garde l'élément pour que l'utilisateur le voie
          await kv.set(PREFIX + item.payload.client_id, { ...item, status: 'failed', error: e.code || e.message });
        }
      }
    };
    if (navigator.locks) await navigator.locks.request('factura-outbox', { ifAvailable: true }, async (lock) => { if (lock) await run(); });
    else await run();
  } finally {
    flushing = false;
    await refreshPending();
    if (sent) emit();
  }
  return sent;
}

export function startOutboxSync() {
  window.addEventListener('online', () => flushOutbox());
  setInterval(() => { if (store.get('pending') > 0) flushOutbox(); }, 45000);
  refreshPending().then(() => flushOutbox());
}
