// Tableau de bord administrateur : statistiques RÉELLES uniquement (comptes et compteurs, jamais de contenu privé).
import { h } from '../core/dom.js';
import { formatDateTime } from '../core/format.js';
import * as api from '../services/api.js';
import { adminShell, barChart, errorBox } from '../ui/admin-shell.js';

const MB = 1024 * 1024;
const fmtBytes = (b) => (b >= 1024 * MB ? `${(b / 1024 / MB).toFixed(2)} Go` : `${(b / MB).toFixed(1)} Mo`);
const iso = (d) => d.toISOString().slice(0, 10);
const CHARTS = [
  ['new_users', 'Nouveaux utilisateurs', '#0562d2'], ['active', 'Utilisateurs actifs', '#0b8f58'],
  ['invoices', 'Factures créées', '#111827'], ['messages', 'Messages (conversations)', '#7c3aed'], ['voice', 'Usage de la voix', '#c2410c'],
];

const stat = (label, value, id) => h('div', { class: 'stat-tile', id }, h('div', { class: 'n' }, String(value ?? 0)), h('div', { class: 'sub' }, label));
const group = (title, ...tiles) => h('section', { class: 'admin-group' }, h('h2', { class: 'section-title' }, title), h('div', { class: 'stat-grid' }, ...tiles));

export default async function admin() {
  const body = h('div', { id: 'admin-body' }, h('p', { class: 'hint' }, 'Chargement…'));
  const el = adminShell('dash', body);
  let range = { preset: '30', bucket: 'day' };
  const chartsBox = h('div', { id: 'admin-charts' });
  const filters = h('div', { class: 'admin-filters' });

  async function loadCharts() {
    const to = new Date(); let from = new Date(); let bucket = 'day';
    if (range.preset === 'custom') { from = new Date(`${range.from}T00:00:00Z`); const t = new Date(`${range.to}T00:00:00Z`); to.setTime(t.getTime()); bucket = range.bucket; } else if (range.preset === 'week') { from.setDate(from.getDate() - 7 * 12); bucket = 'week'; } else if (range.preset === 'month') { from.setMonth(from.getMonth() - 12); bucket = 'month'; } else from.setDate(from.getDate() - Number(range.preset));
    try {
      const rows = await api.adminSeries(iso(from), iso(to), bucket);
      chartsBox.replaceChildren(...CHARTS.map(([key, label, color]) => {
        const tip = h('div', { class: 'chart-tip', 'aria-live': 'polite' }, `Total : ${rows.reduce((s, r) => s + Number(r[key] || 0), 0)} · touchez une barre pour le détail`);
        return h('div', { class: 'chart-wrap', dataset: { chart: key } }, h('h3', null, label), tip, barChart(rows, key, color, tip));
      }));
    } catch (e) { chartsBox.replaceChildren(errorBox(e)); }
  }

  function buildFilters() {
    const sel = h('select', { class: 'select', id: 'range-preset', 'aria-label': 'Période' },
      ...[['7', '7 derniers jours (par jour)'], ['30', '30 derniers jours (par jour)'], ['90', '90 derniers jours (par jour)'], ['week', '12 dernières semaines'], ['month', '12 derniers mois'], ['custom', 'Période personnalisée']]
        .map(([v, l]) => h('option', { value: v, selected: v === range.preset }, l)));
    const from = h('input', { type: 'date', class: 'input', id: 'range-from', 'aria-label': 'Du' });
    const to = h('input', { type: 'date', class: 'input', id: 'range-to', 'aria-label': 'Au' });
    const bucket = h('select', { class: 'select', id: 'range-bucket', 'aria-label': 'Regroupement' }, ...[['day', 'Par jour'], ['week', 'Par semaine'], ['month', 'Par mois']].map(([v, l]) => h('option', { value: v }, l)));
    const custom = h('div', { class: 'row-gap', hidden: true }, from, to, bucket, h('button', { class: 'btn small', type: 'button', id: 'range-apply', onClick: () => { if (from.value && to.value && from.value <= to.value) { range = { preset: 'custom', from: from.value, to: to.value, bucket: bucket.value }; loadCharts(); } } }, 'Appliquer'));
    sel.addEventListener('change', () => { custom.hidden = sel.value !== 'custom'; if (sel.value !== 'custom') { range = { preset: sel.value }; loadCharts(); } });
    filters.replaceChildren(sel, custom);
  }

  async function load() {
    try {
      const [o, hl] = await Promise.all([api.adminOverview(), api.adminHealth()]);
      const u = o.users; const i = o.invoices; const c = o.conversations;
      buildFilters();
      body.replaceChildren(
        h('p', { class: 'hint' }, `Données réelles du serveur, actualisées le ${formatDateTime(new Date(o.generated_at))}. Suivi d’usage actif depuis le ${o.tracking_since ? formatDateTime(new Date(o.tracking_since)) : '—'}.`),
        group('Utilisateurs', stat('Inscrits', u.total, 'st-users-total'), stat('Aujourd’hui', u.today), stat('Cette semaine', u.week), stat('Ce mois', u.month), stat('Actifs aujourd’hui (DAU)', u.dau), stat('Actifs 30 jours (MAU)', u.mau), stat('Comptes suspendus', u.suspended)),
        group('Factures', stat('Total', i.total, 'st-inv-total'), stat('Aujourd’hui', i.today), stat('Cette semaine', i.week), stat('Ce mois', i.month), stat('Dictées à la voix', i.by_voice), stat('Partagées', i.shared), stat('Téléchargées', i.downloaded)),
        group('Conversations et voix', stat('Conversations', c.total), stat('Actives aujourd’hui', c.active_today), stat('Messages aujourd’hui', c.messages_today), stat('Messages vocaux', c.voice_messages), stat('Dictées de facture', c.voice_dictations), stat('Confirmations vocales', c.voice_confirmations)),
        h('section', { class: 'admin-group', id: 'admin-tech' }, h('h2', { class: 'section-title' }, 'Technique'),
          h('div', { class: 'stat-grid' }, stat('Base de données', fmtBytes(hl.db_bytes)), stat('Stockage de fichiers', `${fmtBytes(hl.storage_bytes)} (${hl.storage_objects})`), stat('Connexions actives', hl.connections), stat('Erreurs client 24 h', hl.errors_24h), stat('Erreurs client 7 j', hl.errors_7d)),
          h('p', { class: 'hint' }, 'Service : base de données et API répondent (cette page vient d’en lire les données). Sentry n’est pas intégré à l’application : seules les erreurs que l’application signale elle-même sont comptées ici. Aucune mesure de performance détaillée n’est collectée.'),
          (hl.recent_errors || []).length ? h('details', null, h('summary', null, 'Dernières erreurs signalées'), h('ul', null, ...hl.recent_errors.slice(0, 10).map((x) => h('li', null, `${formatDateTime(new Date(x.at))} — ${x.message} (${x.source || '?'})`)))) : null),
        h('section', { class: 'admin-group' }, h('h2', { class: 'section-title' }, 'Évolution'), filters, chartsBox));
      loadCharts();
    } catch (e) { body.replaceChildren(errorBox(e)); }
  }
  load();
  return { el };
}
