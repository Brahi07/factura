// Connexion par lien de confirmation : email -> lien reçu par e-mail -> clic -> appareil connecté.
// Le retour après le clic est traité au démarrage (main.js) ; si l'utilisateur ouvre le lien dans un autre onglet,
// cet écran se ferme tout seul dès que la session apparaît (synchronisation entre onglets).
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { isEmail } from '../core/format.js';
import { messageFor } from '../core/errors.js';
import { store } from '../core/store.js';
import { sendLink, resendLink } from '../services/auth.js';

const RESEND_SECONDS = 60;

export default async function login() {
  let email = '';
  let mode = 'magiclink';
  let timer = null;
  let cooldown = 0;
  const root = h('main', { class: 'screen no-nav' });

  // Message laissé par le traitement du lien (expiré, déjà utilisé…)
  const linkError = store.get('authError') || '';
  store.set('authError', null);

  const stopTimer = () => { clearInterval(timer); timer = null; };

  function startCooldown() {
    cooldown = RESEND_SECONDS;
    stopTimer();
    timer = setInterval(() => {
      cooldown -= 1;
      const b = root.querySelector('[data-resend]');
      if (b) {
        b.disabled = cooldown > 0;
        b.textContent = cooldown > 0 ? `Renvoyer le lien (${cooldown} s)` : 'Renvoyer le lien';
      }
      if (cooldown <= 0) stopTimer();
    }, 1000);
  }

  function renderEmail(message = '') {
    stopTimer();
    const input = h('input', {
      class: 'input', type: 'email', name: 'email', id: 'email', autocomplete: 'email', inputmode: 'email',
      autocapitalize: 'none', spellcheck: 'false', placeholder: 'vous@exemple.com', required: true, maxlength: 254, value: email,
    });
    const err = h('p', { class: 'error-text', role: 'alert' }, message);
    const btn = h('button', { class: 'btn', type: 'submit' }, 'Continuer');
    const form = h('form', {
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        email = input.value.trim().toLowerCase();
        if (!isEmail(email)) { err.textContent = 'Saisissez une adresse email valide.'; input.classList.add('invalid'); return; }
        err.textContent = ''; btn.disabled = true; btn.replaceChildren(h('span', { class: 'spinner' }));
        try {
          mode = await sendLink(email);
          startCooldown(); renderSent();
        } catch (ex) {
          err.textContent = messageFor(ex);
          btn.disabled = false; btn.replaceChildren('Continuer');
        }
      },
    },
    h('div', { class: 'field' }, h('label', { for: 'email' }, 'Votre adresse email'), input, err),
    btn);
    root.replaceChildren(h('div', { class: 'auth' },
      h('div', { class: 'logo' }, 'FACTURA'),
      h('h1', null, 'Bienvenue 👋'),
      h('p', { class: 'lead' }, 'Entrez votre adresse email. Nous vous envoyons un lien de confirmation pour vous connecter. Pas de mot de passe à retenir.'),
      form,
      h('p', { class: 'legal' }, 'Votre appareil reste connecté. Vos factures sont privées et protégées.')));
    input.focus();
  }

  function renderSent(msg = '') {
    const err = h('p', { class: 'error-text', role: 'alert', style: { textAlign: 'center', minHeight: '22px' } }, msg);
    const ok = h('p', { class: 'hint', role: 'status', style: { textAlign: 'center', minHeight: '22px' } });
    const resend = h('button', {
      class: 'link-btn', type: 'button', 'data-resend': '', disabled: cooldown > 0,
      onClick: async () => {
        resend.disabled = true; err.textContent = ''; ok.textContent = '';
        try {
          mode = await resendLink(email, mode);
          startCooldown(); ok.textContent = 'Un nouveau lien vient d’être envoyé.';
        } catch (ex) { err.textContent = messageFor(ex); resend.disabled = false; }
      },
    }, cooldown > 0 ? `Renvoyer le lien (${cooldown} s)` : 'Renvoyer le lien');

    root.replaceChildren(h('div', { class: 'auth' },
      h('div', { class: 'logo' }, 'FACTURA'),
      h('h1', null, 'Vérifiez votre boîte e-mail'),
      h('div', { class: 'sent-to' }, icon('mail', { size: 22 }), h('span', null, email)),
      h('p', { class: 'lead' }, 'Un lien de confirmation vient de vous être envoyé. Consultez votre boîte e-mail et cliquez sur ce lien pour accéder à FACTURA.'),
      err, ok,
      h('div', { style: { display: 'grid', justifyItems: 'center', marginTop: '10px' } },
        resend,
        h('button', { class: 'link-btn', type: 'button', onClick: () => renderEmail() }, 'Modifier l’adresse email')),
      h('p', { class: 'legal' }, 'Le lien est valable 1 heure et ne s’utilise qu’une fois. Pensez à vérifier vos courriers indésirables.')));
  }

  renderEmail(linkError);
  return { el: root, destroy: stopTimer };
}
