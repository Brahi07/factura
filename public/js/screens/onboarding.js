// Première connexion : identité de l'utilisateur et de sa boutique.
import { h } from '../core/dom.js';
import { store } from '../core/store.js';
import { messageFor } from '../core/errors.js';
import { normalizePhone } from '../core/format.js';
import { updateProfile } from '../services/api.js';
import { currentUser } from '../services/auth.js';
import { toast } from '../core/toast.js';
import config from '../../config.js';

export default async function onboarding({ navigate }) {
  const field = (id, label, props = {}) => {
    const input = h('input', { class: 'input', id, name: id, ...props });
    return { input, el: h('div', { class: 'field' }, h('label', { for: id }, label), input) };
  };
  // Le nom complet saisi à l'inscription est déjà dans le profil : on le répartit entre prénom et nom.
  const [pf = '', ...pl] = (store.get('profile')?.display_name || '').trim().split(/\s+/);
  const first = field('first', 'Prénom', { autocomplete: 'given-name', maxlength: 60, required: true, value: pf });
  const last = field('last', 'Nom', { autocomplete: 'family-name', maxlength: 60, required: true, value: pl.join(' ') });
  const shop = field('shop', 'Nom de la boutique (affiché sur les factures)', { maxlength: 100, placeholder: 'Facultatif' });
  const phone = field('phone', 'Téléphone (affiché sur les factures)', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: `+${config.DEFAULT_COUNTRY_CODE} 70 12 34 56` });
  const err = h('p', { class: 'error-text', role: 'alert' });
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Commencer');

  const form = h('form', {
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      const f = first.input.value.trim(); const l = last.input.value.trim();
      if (!f || !l) { err.textContent = 'Indiquez votre prénom et votre nom.'; return; }
      let p = null;
      if (phone.input.value.trim()) {
        p = normalizePhone(phone.input.value, config.DEFAULT_COUNTRY_CODE);
        if (!p) { err.textContent = 'Numéro de téléphone invalide.'; return; }
      }
      err.textContent = ''; btn.disabled = true; btn.replaceChildren(h('span', { class: 'spinner' }));
      try {
        const profile = await updateProfile(currentUser().id, {
          first_name: f, display_name: `${f} ${l}`.trim(), shop_name: shop.input.value.trim() || `${f} ${l}`.trim(),
          shop_phone: p, phone: p, onboarded: true,
        });
        store.set('profile', profile);
        toast('Bienvenue sur Factura !', { type: 'success' });
        navigate('/home', { replace: true });
      } catch (ex) {
        err.textContent = messageFor(ex);
        btn.disabled = false; btn.replaceChildren('Commencer');
      }
    },
  }, first.el, last.el, shop.el, phone.el, err, btn);

  const el = h('main', { class: 'screen no-nav' },
    h('div', { class: 'auth', style: { paddingTop: '2vh' } },
      h('div', { class: 'logo small' }, 'FACTURA'),
      h('h1', { style: { margin: '18px 0 6px' } }, 'Faisons connaissance'),
      h('p', { class: 'lead' }, 'Ces informations apparaissent sur vos factures. Vous pourrez les modifier plus tard.'),
      form));
  return { el };
}
