// Carte de facture : la MÊME présentation pour l'aperçu, la conversation et l'image partagée.
import { h } from '../core/dom.js';
import { formatCfa, formatDate, formatQty, formatPhone, invoiceNumber } from '../core/format.js';

/**
 * @param {object} inv  { seller_name, seller_phone, number, issued_on, client_name, items[], subtotal, discount, advance, total, balance }
 * @param {{ compact?: boolean, pending?: boolean }} [opts]
 */
export function invoiceCard(inv, { compact = false, pending = false } = {}) {
  const items = inv.items || [];
  const num = Number(inv.number) > 0 ? invoiceNumber(inv.number) : 'En attente';
  const date = formatDate(inv.issued_on);
  const seller = inv.seller_name || '';

  const rows = items.map((it) => h('tr', null,
    h('td', null, it.name),
    h('td', { class: 'ctr' }, `${formatQty(it.qty)}${it.unit ? ` ${it.unit}` : ''}`),
    h('td', { class: 'num' }, formatCfa(it.unit_price)),
    h('td', { class: 'num' }, h('strong', null, formatCfa(it.amount)))));

  const sums = [];
  const hasExtras = Number(inv.discount) > 0 || Number(inv.advance) > 0;
  sums.push(h('div', { class: 'row' }, h('span', null, 'Sous-total'), h('span', null, formatCfa(inv.subtotal))));
  if (Number(inv.discount) > 0) sums.push(h('div', { class: 'row' }, h('span', null, 'Remise'), h('span', null, `-${formatCfa(inv.discount)}`)));
  sums.push(h('div', { class: 'row total' }, h('span', { class: 'small' }, 'Total'), h('span', { class: 'big' }, formatCfa(inv.total))));
  if (hasExtras && Number(inv.advance) > 0) {
    sums.push(h('div', { class: 'row' }, h('span', null, 'Avance versée'), h('span', null, `-${formatCfa(inv.advance)}`)));
    sums.push(h('div', { class: 'row due' }, h('span', null, 'Reste à payer'), h('span', null, formatCfa(inv.balance))));
  }

  return h('article', { class: `inv-card ${compact ? 'compact' : ''}`, 'aria-label': `Facture ${num}` },
    h('div', { class: 'hd' },
      h('div', null,
        h('div', { class: 'shop' }, seller || ' '),
        inv.seller_phone ? h('div', { class: 'shop-phone' }, formatPhone(inv.seller_phone)) : null),
      h('div', { class: 'tag' },
        h('div', { class: 't1' }, 'Facture'),
        h('div', { class: 't2' }, num),
        h('div', { class: 't3' }, date))),
    h('hr'),
    h('div', { class: 'lbl' }, 'Client'),
    h('div', { class: 'client' }, inv.client_name),
    h('table', null,
      h('thead', null, h('tr', null,
        h('th', null, 'Désignation'), h('th', { class: 'ctr' }, 'Qté'), h('th', { class: 'num' }, 'P.U.'), h('th', { class: 'num' }, 'Total'))),
      h('tbody', null, ...rows)),
    h('div', { class: 'sums' }, ...sums),
    inv.note ? h('p', { class: 'hint', style: { marginTop: '12px' } }, inv.note) : null,
    h('div', { class: 'ft' },
      h('div', null, 'Merci pour votre confiance.', h('small', null, `Facture ${num}${date ? ` · ${date}` : ''}${pending ? ' · en attente d’envoi' : ''}`)),
      h('div', { class: 'sig' }, seller || ' ', h('small', { class: 'sr-only' }, ' Signature'), h('small', { 'aria-hidden': 'true' }, 'Signature'))));
}

/** Adapte une ligne `invoices` + le profil du vendeur au format de la carte. */
export function invoiceView(row, profile) {
  return {
    ...row,
    seller_name: row.seller_name ?? (profile?.shop_name || profile?.display_name || ''),
    seller_phone: row.seller_phone ?? profile?.shop_phone ?? null,
  };
}
