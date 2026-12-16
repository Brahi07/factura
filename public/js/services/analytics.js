// Statistiques d'usage minimales (visites, installations) — aucun contenu de facture, aucun tiers.
//  - visite = ouverture ou retour au premier plan après plus de 30 min d'inactivité ;
//  - installation = événement « appinstalled » communiqué par le navigateur ;
//  - les événements sont mis en file localement puis envoyés une fois connecté (dédoublonnés par id côté serveur).

import { uuid } from '../core/dom.js';
import { trackEvent } from './api.js';
import { store } from '../core/store.js';

const QUEUE_KEY = 'factura.events.v1';
const ACTIVE_KEY = 'factura.lastActive';
const INSTALL_KEY = 'factura.installId';
const VISIT_GAP_MS = 30 * 60 * 1000;

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

function readQueue() {
  try { return JSON.parse(ls.get(QUEUE_KEY) || '[]'); } catch { return []; }
}
function writeQueue(q) { ls.set(QUEUE_KEY, JSON.stringify(q.slice(-50))); }

function enqueue(kind, id) {
  const q = readQueue();
  if (!q.some((e) => e.id === id)) q.push({ kind, id });
  writeQueue(q);
  flush();
}

let flushing = false;
export async function flush() {
  if (flushing || !store.get('session') || !navigator.onLine) return;
  flushing = true;
  try {
    for (const ev of readQueue()) {
      try {
        await trackEvent(ev.kind, ev.id);
        writeQueue(readQueue().filter((e) => e.id !== ev.id));
      } catch (e) {
        if (e.network || e.status >= 500 || e.status === 429) break;
        writeQueue(readQueue().filter((x) => x.id !== ev.id)); // événement refusé : on l'abandonne
      }
    }
  } finally { flushing = false; }
}

/** Usage fonctionnel anonyme (partage, téléchargement, voix) : un compteur, jamais le contenu. */
export const trackUsage = (kind) => enqueue(kind, uuid());

function touchVisit() {
  const now = Date.now();
  const last = Number(ls.get(ACTIVE_KEY) || 0);
  if (!last || now - last > VISIT_GAP_MS) enqueue('visit', uuid());
  ls.set(ACTIVE_KEY, String(now));
}

export function startAnalytics() {
  touchVisit();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') touchVisit(); });
  window.addEventListener('appinstalled', () => {
    let id = ls.get(INSTALL_KEY);
    if (!id) { id = uuid(); ls.set(INSTALL_KEY, id); enqueue('install', id); }
  });
  store.on('session', (s) => { if (s) flush(); });
  window.addEventListener('online', flush);
  flush();
}
