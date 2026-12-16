// Accueil : salutation, grande carte « Nouvelle facture », accès rapide, dernières factures.
import { h } from '../core/dom.js';
import { themeText } from '../services/theme.js';
import { icon } from '../core/icons.js';
import { store } from '../core/store.js';
import { formatCfa, formatDate, invoiceNumber } from '../core/format.js';
import { avatar } from '../ui/components.js';
import { listInvoices } from '../services/api.js';
import * as kv from '../services/kv.js';
import { listOutbox, onOutboxChange } from '../services/outbox.js';
import { computeTotals } from '../core/invoice-math.js';

export default async function home() {
  const profile = store.get('profile') || {};
  const firstName = profile.first_name || String(profile.display_name || '').split(' ')[0] || '';

  const recent = h('div', { class: 'recent' });
  const recentTitle = h('h2', { class: 'section-title', hidden: true }, 'Dernières factures');
  const unreadBadge = h('span', { class: 'badge', hidden: true });
  const syncUnread = (n) => { unreadBadge.hidden = !n; unreadBadge.textContent = n > 99 ? '99+' : String(n); };
  syncUnread(store.get('unread'));
  const offUnread = store.on('unread', syncUnread);

  const installSlot = h('div');
  function paintInstall() {
    const ev = store.get('installPrompt');
    installSlot.replaceChildren(ev ? h('div', { class: 'install-card' },
      icon('download', { size: 28 }),
      h('div', { style: { flex: 1 } }, h('strong', null, 'Installer Factura'), h('span', { class: 'hint' }, 'Accès direct depuis votre écran d’accueil')),
      h('button', { class: 'btn small', type: 'button', onClick: async () => { ev.prompt(); await ev.userChoice; store.set('installPrompt', null); } }, 'Installer')) : '');
  }
  paintInstall();
  const offInstall = store.on('installPrompt', paintInstall);

  const pendingSlot = h('div');
  async function paintPending() {
    const items = await listOutbox();
    pendingSlot.replaceChildren(items.length ? h('div', { class: 'banner warn' }, icon('clock', { size: 20 }),
      h('span', null, `${items.length} facture${items.length > 1 ? 's' : ''} en attente d’envoi. Elle${items.length > 1 ? 's seront envoyées' : ' sera envoyée'} dès que le réseau reviendra.`)) : '');
  }
  paintPending();
  const offOutbox = onOutboxChange(() => { paintPending(); load(); });

  function row(inv, pending) {
    return h('a', { class: 'inv-row', href: `#/invoice/${pending ? inv.client_id : inv.id}` },
      h('div', { class: 'left' },
        h('div', { class: 'who' }, inv.client_name),
        h('div', { class: 'meta' }, `${pending ? 'En attente' : invoiceNumber(inv.number)} · ${formatDate(inv.issued_on)}`)),
      h('div', { class: 'amt' }, formatCfa(inv.total)));
  }

  async function load() {
    let rows = null;
    const cached = (await kv.get('cache:recent')) || (await kv.get('cache:invoices'));
    if (cached) paint(cached.slice(0, 3));
    try {
      rows = await listInvoices({ limit: 3 }); // l'accueil n'affiche que 3 factures : inutile d'en télécharger 40
      await kv.set('cache:recent', rows);
      paint(rows);
    } catch { /* hors-ligne : le cache est déjà affiché */ }
  }

  async function paint(rows) {
    const pend = (await listOutbox()).map((o) => ({ ...o.payload, total: computeTotals(o.payload.items, o.payload.discount, o.payload.advance).total, _pending: true }));
    const all = [...pend.map((p) => row(p, true)), ...rows.map((r) => row(r, false))].slice(0, 3);
    recent.replaceChildren(...all);
    recentTitle.hidden = all.length === 0;
  }

  load();

  const el = h('main', { class: 'screen' },
    h('header', { class: 'home-head' },
      h('div', { class: 'logo' }, 'FACTURA'),
      h('a', { class: 'icon-btn soft avatar-btn', href: '#/profile', 'aria-label': 'Mon profil' }, profile.avatar_url ? avatar(profile.display_name, profile.avatar_url, 'sm') : icon('user', { size: 26 }))),
    h('h1', { class: 'greet' }, themeText('home_title', 'Bonjour {prenom} 👋', { prenom: firstName })),
    h('p', { class: 'greet-sub' }, themeText('home_subtitle', 'Prêt à créer une nouvelle facture ?')),
    installSlot,
    pendingSlot,
    h('a', { class: 'hero', href: '#/new', 'aria-label': 'Nouvelle facture, appuyez pour parler' },
      h('div', { class: 'mic' }, icon('mic', { size: 56, strokeWidth: 2.2 })),
      h('h2', null, 'Nouvelle facture'),
      h('p', null, 'Appuyez pour parler'),
      h('div', { class: 'cta' }, h('span', null, 'Créer une facture'), icon('arrow-right', { size: 26 }))),
    h('h2', { class: 'section-title' }, 'Accès rapide'),
    h('div', { class: 'quick' },
      h('a', { class: 'quick-card', href: '#/history' },
        h('div', { class: 'top' }, icon('file', { size: 30 }), icon('arrow-up-right', { size: 20 })),
        h('div', null, h('strong', null, 'Historique'), h('span', { class: 'sub' }, 'Consulter les factures'))),
      h('a', { class: 'quick-card', href: '#/messages' },
        h('div', { class: 'top' }, icon('message', { size: 30 })),
        h('div', null, h('strong', null, 'Messages', unreadBadge), h('span', { class: 'sub' }, 'Vos notifications')))),
    recentTitle, recent);

  return { el, destroy() { offUnread(); offInstall(); offOutbox(); } };
}
