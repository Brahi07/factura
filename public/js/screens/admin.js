// Administration (réservée au rôle is_admin, vérifié CÔTÉ SERVEUR par admin_stats).
import { h, svg } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { messageFor } from '../core/errors.js';
import { formatDateTime } from '../core/format.js';
import { adminStats } from '../services/api.js';
import { topbar } from '../ui/components.js';

const METRICS = [
  { key: 'visit', label: 'Visites', icon: 'eye', color: '#0562d2' },
  { key: 'install', label: 'Installations détectées', icon: 'phone', color: '#0b8f58' },
  { key: 'invoice', label: 'Factures générées', icon: 'file', color: '#111827' },
];
const PERIODS = [
  { id: 'today', label: 'Aujourd’hui', days: 1 },
  { id: '7', label: '7 derniers jours', days: 7 },
  { id: '30', label: '30 derniers jours', days: 30 },
];

const sum = (arr, key) => arr.reduce((s, d) => s + d[key], 0);

function niceMax(v) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p) * p;
}

function lineChart(series, key, color, tip) {
  const W = 640; const H = 230; const L = 40; const R = 16; const T = 14; const B = 36;
  const max = niceMax(Math.max(...series.map((d) => d[key]), 1));
  const x = (i) => L + (i * (W - L - R)) / Math.max(1, series.length - 1);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Évolution : ${key}` });
  for (let t = 0; t <= 4; t += 1) {
    const v = (max / 4) * t;
    root.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#e5eaf2', 'stroke-width': 1 }));
    const label = svg('text', { x: L - 8, y: y(v) + 5, 'text-anchor': 'end', 'font-size': 14, fill: '#5b6676' });
    label.textContent = String(Math.round(v * 10) / 10);
    root.append(label);
  }
  [0, Math.floor((series.length - 1) / 2), series.length - 1].forEach((i, k) => {
    const label = svg('text', { x: x(i), y: H - 10, 'text-anchor': k === 0 ? 'start' : k === 2 ? 'end' : 'middle', 'font-size': 14, fill: '#5b6676' });
    label.textContent = series[i].day;
    root.append(label);
  });
  root.append(svg('polyline', { points: series.map((d, i) => `${x(i)},${y(d[key])}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 3, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  const dots = series.map((d, i) => {
    const c = svg('circle', { cx: x(i), cy: y(d[key]), r: 4, fill: '#fff', stroke: color, 'stroke-width': 2.5 });
    root.append(c); return c;
  });
  const show = (clientX) => {
    const rect = root.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const i = Math.max(0, Math.min(series.length - 1, Math.round(((px - L) / (W - L - R)) * (series.length - 1))));
    dots.forEach((c, k) => { c.setAttribute('r', k === i ? 7 : 4); c.setAttribute('fill', k === i ? color : '#fff'); });
    tip.textContent = `${series[i].day} — ${series[i][key]}`;
  };
  root.addEventListener('pointerdown', (e) => show(e.clientX));
  root.addEventListener('pointermove', (e) => { if (e.pressure > 0 || e.pointerType === 'mouse') show(e.clientX); });
  return root;
}

export default async function admin({ navigate }) {
  const body = h('div');
  const stamp = h('p', { class: 'hint' });
  let data = null;
  let period = 'today';

  function trend(cur, prev) {
    if (!cur && !prev) return h('span', { class: 'sub' }, 'Aucune activité sur la période précédente');
    const d = cur - prev;
    return h('span', { class: d >= 0 ? 'trend-up' : 'trend-down' }, `${d >= 0 ? '+' : ''}${d} par rapport à la période précédente (${prev})`);
  }

  function paint() {
    const s = data.series;
    const days = PERIODS.find((p) => p.id === period).days;
    const cur = s.slice(-days);
    const prev = s.slice(-2 * days, -days);

    const select = h('select', { class: 'select', 'aria-label': 'Période' }, ...PERIODS.map((p) => h('option', { value: p.id, selected: p.id === period }, p.label)));
    select.addEventListener('change', () => { period = select.value; paint(); });

    const cards = METRICS.map((m) => h('section', { class: 'stat' },
      h('div', { class: 'ic' }, icon(m.icon, { size: 30 })),
      h('h3', null, m.label),
      h('div', { class: 'n' }, String(sum(cur, m.key))),
      h('div', { class: 'sub' }, `${PERIODS.find((p) => p.id === period).label} · UTC+0`),
      h('div', { style: { margin: '8px 0' } }, trend(sum(cur, m.key), sum(prev, m.key))),
      h('div', { class: 'total' }, 'Depuis le début du suivi : ', h('strong', null, String(data.totals[m.key])))));
    cards.push(h('section', { class: 'stat' },
      h('div', { class: 'ic' }, icon('user', { size: 30 })),
      h('h3', null, 'Utilisateurs inscrits'),
      h('div', { class: 'n' }, String(data.users_total))));

    const charts = METRICS.map((m) => {
      const tip = h('div', { class: 'chart-tip', 'aria-live': 'polite' }, 'Touchez le graphique pour voir une valeur');
      return h('div', { class: 'chart-wrap' }, h('h3', null, m.label), tip, lineChart(s.slice(-30), m.key, m.color, tip));
    });

    body.replaceChildren(
      h('h2', { class: 'section-title' }, 'Vue d’ensemble'), select, h('div', { style: { height: '14px' } }), ...cards,
      h('hr', { class: 'divider' }),
      h('h2', { class: 'section-title' }, 'Progression de Factura'),
      h('p', { class: 'hint', style: { marginBottom: '14px' } }, `Collecte depuis le ${data.first_event_at ? formatDateTime(new Date(data.first_event_at)) : '—'}. Échelles indépendantes, valeurs réelles.`),
      ...charts,
      h('div', { class: 'notes' },
        h('p', null, 'Visite : ouverture ou reprise visible après 30 minutes d’inactivité. Les changements de page ne créent pas de visite.'),
        h('p', null, 'Installations : uniquement l’événement d’installation communiqué par le navigateur. Certaines installations, notamment sur iPhone, ne sont pas détectables.'),
        h('p', null, 'Factures : créations comptées par le serveur, une seule fois par facture. Modifications exclues.')));
  }

  async function load() {
    refreshBtn.disabled = true;
    try {
      data = await adminStats(60);
      stamp.textContent = `Dernière actualisation : ${formatDateTime(new Date())}`;
      paint();
    } catch (e) {
      body.replaceChildren(h('div', { class: 'banner error' }, e.status === 403 || e.code === 'forbidden' || e.status === 400 ? 'Accès réservé à l’administrateur.' : messageFor(e)));
    }
    refreshBtn.disabled = false;
  }

  const refreshBtn = h('button', { class: 'btn outline small', type: 'button', onClick: load }, icon('refresh', { size: 20 }), 'Actualiser');
  load();

  return { el: h('main', { class: 'screen admin' }, topbar('Administration', { onBack: () => navigate('/profile') }), stamp, refreshBtn, h('hr', { class: 'divider' }), body) };
}
