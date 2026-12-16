// Cercle de chargement (rotation CSS, aucune image). Accessible : annoncé comme « chargement en cours ».
import { h } from '../core/dom.js';
import { netBusy } from '../core/busy.js';

export function spinner({ size = 22, label = 'Chargement en cours' } = {}) {
  const s = h('span', { class: 'spin', role: 'status', 'aria-label': label });
  s.style.width = `${size}px`; s.style.height = `${size}px`;
  return s;
}

/** Écran de chargement plein cadre (premier affichage lent). */
export function loadingView(text = 'Chargement…') {
  return h('div', { class: 'loading-screen' }, spinner({ size: 44 }), h('p', { class: 'hint' }, text));
}

/** Voyant global « connexion lente » : cercle qui tourne tant qu'une requête traîne plus d'une seconde. */
export function mountNetIndicator(parent = document.body) {
  const pill = h('div', { class: 'net-indicator', hidden: true, role: 'status', 'aria-live': 'polite' }, spinner({ size: 18, label: 'Connexion lente' }), h('span', null, 'Connexion lente…'));
  parent.append(pill);
  netBusy.subscribe((v) => { pill.hidden = !v; });
  return pill;
}
