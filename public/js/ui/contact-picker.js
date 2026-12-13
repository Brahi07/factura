// Sélecteur de contact (conversations existantes + recherche par email / téléphone) pour envoyer une facture.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { messageFor } from '../core/errors.js';
import { avatar } from './components.js';
import { findUser, myConversations, openConversation } from '../services/api.js';
import { normalizePhone, isEmail } from '../core/format.js';
import config from '../../config.js';

/** @param {(target: {conversationId: string, name: string}) => void} onPick */
export function contactPicker(onPick) {
  const results = h('div');
  const input = h('input', { class: 'input', type: 'text', inputmode: 'email', placeholder: 'Email ou +226 70 12 34 56', 'aria-label': 'Rechercher un contact', autocomplete: 'off', autocapitalize: 'none' });
  const msg = h('p', { class: 'error-text', role: 'alert' });

  async function pickConversation(c) { onPick({ conversationId: c.conversation_id, name: c.other_name }); }

  async function pickUser(u) {
    try {
      const id = await openConversation(u.id);
      onPick({ conversationId: id, name: u.display_name || u.shop_name || 'Contact' });
    } catch (e) { msg.textContent = messageFor(e); }
  }

  async function search() {
    msg.textContent = '';
    const raw = input.value.trim();
    const q = isEmail(raw) ? raw.toLowerCase() : normalizePhone(raw, config.DEFAULT_COUNTRY_CODE);
    if (!q) { msg.textContent = 'Saisissez un email complet ou un numéro avec indicatif.'; return; }
    try {
      const users = await findUser(q);
      results.replaceChildren(...(users.length
        ? users.map((u) => h('button', { class: 'option', type: 'button', onClick: () => pickUser(u) },
          avatar(u.display_name || u.shop_name, u.avatar_url, 'sm'),
          h('span', null, u.display_name || u.shop_name || 'Utilisateur', h('small', null, u.email_hint))))
        : [h('p', { class: 'hint' }, 'Aucun utilisateur de Factura trouvé avec ces informations.')]));
    } catch (e) { msg.textContent = messageFor(e); }
  }

  const root = h('div', null,
    h('div', { class: 'find', style: { boxShadow: 'none', padding: 0, border: 0 } },
      h('div', { class: 'search-box' }, icon('search', { size: 20 }), input),
      h('button', { class: 'go', type: 'button', 'aria-label': 'Rechercher', onClick: search }, icon('search', { size: 22 }))),
    msg, results);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });

  const convs = h('div');
  root.append(h('div', { class: 'label', style: { margin: '14px 0 4px' } }, 'Conversations récentes'), convs);
  myConversations().then((rows) => {
    convs.replaceChildren(...(rows.length ? rows.slice(0, 8).map((c) => h('button', { class: 'option', type: 'button', onClick: () => pickConversation(c) },
      avatar(c.other_name, c.other_avatar, 'sm'), h('span', null, c.other_name))) : [h('p', { class: 'hint' }, 'Aucune conversation pour le moment.')]));
  }).catch(() => convs.replaceChildren(h('p', { class: 'hint' }, 'Connexion requise pour afficher vos conversations.')));
  return root;
}
