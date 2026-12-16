// Coque de l'espace administrateur : navigation propre, indépendante de l'espace utilisateur.
// L'accès réel est contrôlé côté serveur (fonctions admin_* + RLS) ; ici on ne fait qu'afficher « accès refusé ».
import { h, svg } from '../core/dom.js';
import { messageFor } from '../core/errors.js';

export const isForbidden = (e) => e && (e.status === 403 || e.code === 'forbidden' || e.code === '42501' || /forbidden/i.test(e.message || ''));

export const forbiddenBox = () => h('div', { class: 'banner error', role: 'alert', id: 'admin-denied' }, 'Accès refusé : cet espace est réservé aux administrateurs.');
export const errorBox = (e) => (isForbidden(e) ? forbiddenBox() : h('div', { class: 'banner error', role: 'alert' }, messageFor(e)));

const LINKS = [
  ['dash', '#/admin', 'Tableau de bord'],
  ['users', '#/admin/users', 'Utilisateurs'],
  ['design', '#/admin/design', 'Personnalisation'],
  ['log', '#/admin/log', 'Journal'],
];

export function adminShell(active, ...children) {
  return h('main', { class: 'screen no-nav admin-shell' },
    h('header', { class: 'admin-head' },
      h('h1', null, 'Administration FACTURA'),
      h('a', { class: 'btn ghost small', href: '#/profile' }, 'Quitter l’administration')),
    h('nav', { class: 'admin-nav', 'aria-label': 'Administration' },
      ...LINKS.map(([id, href, label]) => h('a', { href, class: 'admin-tab', 'aria-current': id === active ? 'page' : null }, label))),
    ...children);
}

const niceMax = (v) => { if (v <= 4) return 4; const p = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / p) * p; };

/** Histogramme simple, valeurs réelles, échelle propre à chaque graphique. */
export function barChart(rows, key, color, tip) {
  const W = 640; const H = 210; const L = 40; const R = 10; const T = 12; const B = 30;
  const max = niceMax(Math.max(...rows.map((d) => Number(d[key]) || 0), 1));
  const step = (W - L - R) / Math.max(1, rows.length);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Graphique ${key}`, class: 'chart' });
  for (let t = 0; t <= 4; t += 1) {
    const v = (max / 4) * t;
    root.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#e5eaf2' }));
    const l = svg('text', { x: L - 6, y: y(v) + 5, 'text-anchor': 'end', 'font-size': 13, fill: '#5b6676' }); l.textContent = String(Math.round(v * 10) / 10); root.append(l);
  }
  const bars = rows.map((d, i) => {
    const v = Number(d[key]) || 0;
    const r = svg('rect', { x: L + i * step + step * 0.15, y: y(v), width: Math.max(1, step * 0.7), height: H - B - y(v), fill: color, rx: 2, 'data-v': String(v) });
    r.addEventListener('pointerdown', () => { tip.textContent = `${d.bucket} — ${v}`; });
    root.append(r); return r;
  });
  [0, Math.floor((rows.length - 1) / 2), rows.length - 1].forEach((i, k) => {
    if (!rows[i]) return;
    const l = svg('text', { x: L + i * step + step / 2, y: H - 8, 'text-anchor': k === 0 ? 'start' : k === 2 ? 'end' : 'middle', 'font-size': 13, fill: '#5b6676' });
    l.textContent = rows[i].bucket; root.append(l);
  });
  return root;
}
