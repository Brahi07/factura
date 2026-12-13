// Historique des factures : recherche, pagination, factures en attente d'envoi, cache hors-ligne.
import { h, debounce } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { formatCfa, formatDate, invoiceNumber } from '../core/format.js';
import { messageFor } from '../core/errors.js';
import { fold } from '../voice/numbers-fr.js';
import { topbar } from '../ui/components.js';
import { listInvoices } from '../services/api.js';
import * as kv from '../services/kv.js';
import { listOutbox, onOutboxChange } from '../services/outbox.js';
import { computeTotals } from '../core/invoice-math.js';

const PAGE = 40;

export default async function history({ navigate }) {
  let rows = [];
  let pending = [];
  let hasMore = false;
  let query = '';
  let offlineNote = false;

  const list = h('div', { class: 'stack' });
  const banner = h('div');
  const more = h('button', { class: 'btn outline small', type: 'button', hidden: true, style: { margin: '14px auto 0' } }, 'Charger plus');
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Rechercher un client ou un numéro', 'aria-label': 'Rechercher une facture', autocomplete: 'off' });

  function rowEl(inv, isPending) {
    const href = `#/invoice/${isPending ? inv.client_id : inv.id}`;
    return h('a', { class: 'inv-row', href },
      h('div', { class: 'left' },
        h('div', { class: 'who' }, inv.client_name),
        h('div', { class: 'meta' }, isPending
          ? h('span', { class: `pill ${inv._status === 'failed' ? 'error' : 'warn'}` }, icon('clock', { size: 14 }), inv._status === 'failed' ? 'Échec d’envoi' : 'En attente')
          : `${invoiceNumber(inv.number)} · ${formatDate(inv.issued_on)}`)),
      h('div', { class: 'amt' }, formatCfa(inv.total)));
  }

  function paint() {
    const q = fold(query.trim());
    const match = (r) => !q || fold(r.client_name).includes(q) || (r.number && invoiceNumber(r.number).toLowerCase().includes(q))
      || String(r.number) === q.replace(/^fac-?0*/, '');
    const items = [...pending.filter(match).map((p) => rowEl(p, true)), ...rows.filter(match).map((r) => rowEl(r, false))];
    list.replaceChildren(...(items.length ? items : [h('div', { class: 'empty' },
      h('div', { class: 'ic' }, icon('file', { size: 34 })),
      h('p', null, q ? 'Aucune facture ne correspond à votre recherche.' : 'Aucune facture pour le moment.'),
      q ? null : h('a', { class: 'btn small', href: '#/new', style: { textDecoration: 'none' } }, 'Créer ma première facture'))]));
    more.hidden = !hasMore || !!q;
    banner.replaceChildren(offlineNote ? h('div', { class: 'banner warn' }, icon('wifioff', { size: 20 }), h('span', null, 'Hors connexion : affichage des dernières factures enregistrées.')) : '');
  }

  async function loadPending() {
    pending = (await listOutbox()).map((o) => ({
      ...o.payload, _status: o.status, total: computeTotals(o.payload.items, o.payload.discount, o.payload.advance).total,
    }));
  }

  async function loadFirst() {
    await loadPending();
    const cached = await kv.get('cache:invoices');
    if (cached) { rows = cached; hasMore = cached.length >= PAGE; paint(); }
    else list.replaceChildren(...[0, 1, 2, 3].map(() => h('div', { class: 'skeleton', style: { height: '84px' } })));
    try {
      rows = await listInvoices({ limit: PAGE });
      hasMore = rows.length >= PAGE;
      offlineNote = false;
      await kv.set('cache:invoices', rows);
    } catch (e) {
      offlineNote = !!e.network;
      if (!e.network && !cached) { list.replaceChildren(h('p', { class: 'error-text' }, messageFor(e))); return; }
    }
    paint();
  }

  more.addEventListener('click', async () => {
    const last = rows[rows.length - 1];
    more.disabled = true;
    try {
      const next = await listInvoices({ before: last.created_at, limit: PAGE });
      rows = rows.concat(next);
      hasMore = next.length >= PAGE;
      paint();
    } catch (e) { banner.replaceChildren(h('p', { class: 'error-text' }, messageFor(e))); }
    more.disabled = false;
  });

  search.addEventListener('input', debounce(() => { query = search.value; paint(); }, 120));
  const off = onOutboxChange(async () => { await loadPending(); paint(); loadFirst(); });
  loadFirst();

  const el = h('main', { class: 'screen' },
    topbar('Historique', { onBack: () => navigate('/home') }),
    h('div', { class: 'search-box' }, icon('search', { size: 20 }), search),
    banner, list, more);
  return { el, destroy: off };
}
