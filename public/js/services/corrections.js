// Apprentissage local des corrections de prononciation (« malia » -> « Maria »).
// Après 2 corrections identiques, la correction est appliquée automatiquement aux prochaines dictées.
// Après 3, et seulement si l'utilisateur a activé « Aider à améliorer FACTURA », la paire (mot entendu,
// mot corrigé) est envoyée de façon anonyme — jamais de client, de prix, de facture ni de numéro.

import { fold } from '../voice/numbers-fr.js';
import { submitCorrections } from './api.js';

const keyFor = (uid) => `factura.corrections.${uid}`;

function load(uid) {
  try { return JSON.parse(localStorage.getItem(keyFor(uid)) || '{}'); } catch { return {}; }
}
function save(uid, map) {
  try { localStorage.setItem(keyFor(uid), JSON.stringify(map)); } catch { /* ignore */ }
}

export function correctionMap(uid) {
  const out = {};
  for (const [heard, v] of Object.entries(load(uid))) if (v.count >= 2) out[heard] = v.to;
  return out;
}

/** Compare le brouillon dicté et la facture finale (même nombre de lignes) et mémorise les différences. */
export function learnFromEdit(uid, dictatedNames, finalNames) {
  if (dictatedNames.length !== finalNames.length) return;
  const map = load(uid);
  dictatedNames.forEach((heard, i) => {
    const to = String(finalNames[i] || '').trim();
    const h = fold(heard).trim();
    if (!h || !to || fold(to) === h || h.length > 60 || to.length > 60 || /\d/.test(h + to)) return;
    const cur = map[h] && map[h].to === to ? map[h] : { to, count: 0, shared: false };
    map[h] = { ...cur, to, count: cur.count + 1 };
  });
  save(uid, map);
}

export async function shareIfAllowed(uid, optedIn) {
  if (!optedIn || !navigator.onLine) return;
  const map = load(uid);
  const batch = Object.entries(map).filter(([, v]) => v.count >= 3 && !v.shared).slice(0, 20);
  if (!batch.length) return;
  try {
    await submitCorrections(batch.map(([heard, v]) => ({ heard, corrected: v.to })));
    batch.forEach(([heard]) => { map[heard].shared = true; });
    save(uid, map);
  } catch { /* réessaiera plus tard */ }
}

export function clearCorrections(uid) {
  try { localStorage.removeItem(keyFor(uid)); } catch { /* ignore */ }
}
