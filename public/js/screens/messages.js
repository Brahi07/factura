// Messagerie : recherche d'un contact (email vérifié ou téléphone déclaré) et liste des conversations.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { store } from '../core/store.js';
import { messageFor } from '../core/errors.js';
import { formatChatTime, isEmail, normalizePhone } from '../core/format.js';
import { avatar, confirmSheet, topbar } from '../ui/components.js';
import { findUser, myConversations, openConversation } from '../services/api.js';
import { signOut } from '../services/auth.js';
import * as kv from '../services/kv.js';
import config from '../../config.js';

function preview(c, me) {
  const mine = c.last_sender === me ? 'Vous : ' : '';
  if (c.last_kind === 'voice') return `${mine}🎙️ Message vocal`;
  if (c.last_kind === 'invoice') return `${mine}🧾 Facture`;
  if (c.last_kind === 'text') return `${mine}${c.last_body || ''}`;
  return 'Nouvelle conversation';
}

export default async function messages({ navigate }) {
  const me = store.get('session').user.id;
  const list = h('div');
  const found = h('div', { class: 'found' });
  const err = h('p', { class: 'error-text', role: 'alert' });
  const input = h('input', { class: 'input', type: 'text', inputmode: 'email', placeholder: '+226 70 12 34 56', 'aria-label': 'Rechercher un contact par téléphone ou email', autocomplete: 'off', autocapitalize: 'none' });
  let timer;

  function paint(rows) {
    list.replaceChildren(...(rows.length ? rows.map((c) => h('a', { class: 'conv', href: `#/chat/${c.conversation_id}` },
      avatar(c.other_name, c.other_avatar),
      h('div', { class: 'mid' },
        h('div', { class: 'name' }, h('span', null, c.other_name), h('time', null, formatChatTime(c.last_at))),
        h('div', { class: 'prev' }, h('span', null, preview(c, me)), Number(c.unread) > 0 ? h('span', { class: 'badge' }, String(c.unread)) : null))))
      : [h('div', { class: 'empty' }, h('div', { class: 'ic' }, icon('message', { size: 34 })),
        h('p', null, 'Aucune conversation. Recherchez un contact avec son email ou son numéro pour lui envoyer une facture.')) ]));
  }

  async function load() {
    const cached = await kv.get('cache:conversations');
    if (cached && !list.firstChild) paint(cached);
    try {
      const rows = await myConversations();
      await kv.set('cache:conversations', rows);
      store.set('unread', rows.reduce((n, r) => n + Number(r.unread || 0), 0));
      paint(rows);
    } catch (e) { if (!cached) list.replaceChildren(h('p', { class: 'error-text' }, messageFor(e))); }
  }

  async function search() {
    err.textContent = ''; found.replaceChildren();
    const raw = input.value.trim();
    const q = isEmail(raw) ? raw.toLowerCase() : normalizePhone(raw, config.DEFAULT_COUNTRY_CODE);
    if (!q) { err.textContent = 'Saisissez un email complet ou un numéro (ex. +226 70 12 34 56).'; return; }
    try {
      const users = await findUser(q);
      if (!users.length) { found.replaceChildren(h('p', { class: 'hint' }, 'Aucun utilisateur de Factura trouvé. Invitez cette personne à installer l’application.')); return; }
      found.replaceChildren(...users.map((u) => h('button', {
        class: 'conv', type: 'button',
        onClick: async () => {
          try { navigate(`/chat/${await openConversation(u.id)}`); } catch (e) { err.textContent = messageFor(e); }
        },
      }, avatar(u.display_name || u.shop_name, u.avatar_url),
      h('div', { class: 'mid' }, h('div', { class: 'name' }, h('span', null, u.display_name || u.shop_name || 'Utilisateur')),
        h('div', { class: 'prev' }, h('span', null, u.via === 'phone' ? `${u.email_hint} · numéro non vérifié` : u.email_hint))))));
    } catch (e) { err.textContent = messageFor(e); }
  }

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
  load();
  timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 15000);

  const el = h('main', { class: 'screen' },
    topbar('Messages', {
      onBack: () => navigate('/home'),
      actions: [
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Réglages', onClick: () => navigate('/profile') }, icon('settings', { size: 26 })),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Se déconnecter', onClick: async () => {
          if (await confirmSheet({ title: 'Se déconnecter ?', text: 'Vous devrez vous reconnecter avec votre email et votre mot de passe.', confirmLabel: 'Se déconnecter' })) await signOut();
        } }, icon('log-out', { size: 26 })),
      ],
    }),
    h('div', { class: 'find' },
      h('div', { class: 'search-box' }, icon('search', { size: 20 }), input),
      h('button', { class: 'go', type: 'button', 'aria-label': 'Trouver le contact', onClick: search }, icon('user-plus', { size: 24 }))),
    err, found, list);

  return { el, destroy: () => clearInterval(timer) };
}
