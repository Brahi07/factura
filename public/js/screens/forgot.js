// Mot de passe oublié : envoi de l'e-mail de réinitialisation. Concerne aussi les anciens utilisateurs
// (connexion par lien magique) qui n'ont pas encore de mot de passe : leur compte et leurs données sont conservés.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { isEmail } from '../core/format.js';
import { messageFor } from '../core/errors.js';
import { requestPasswordReset } from '../services/auth.js';
import { field, spinnerButton, authLayout, linkButton } from '../ui/auth-form.js';

export default async function forgot({ navigate }) {
  const root = h('main', { class: 'screen no-nav' });
  let timer = null; let cooldown = 0; let sentTo = '';
  const stopTimer = () => { clearInterval(timer); timer = null; };
  function startCooldown() {
    cooldown = 60; stopTimer();
    timer = setInterval(() => {
      cooldown -= 1;
      const b = root.querySelector('[data-resend]');
      if (b) { b.disabled = cooldown > 0; b.textContent = cooldown > 0 ? `Renvoyer l’e-mail (${cooldown} s)` : 'Renvoyer l’e-mail'; }
      if (cooldown <= 0) stopTimer();
    }, 1000);
  }

  function renderForm(prefill = '') {
    stopTimer();
    const mail = field('email', 'Adresse email', {
      type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false',
      placeholder: 'vous@exemple.com', required: true, maxlength: 254, value: prefill,
    });
    const formError = h('p', { class: 'form-error', role: 'alert' });
    const btn = spinnerButton('Envoyer le lien');
    const form = h('form', {
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault(); formError.textContent = '';
        const em = mail.input.value.trim().toLowerCase();
        if (!isEmail(em)) { mail.fail('Saisissez une adresse email valide.'); return; }
        btn.busy();
        try { await requestPasswordReset(em); sentTo = em; startCooldown(); renderSent(); }
        catch (ex) { btn.idle(); formError.textContent = messageFor(ex); }
      },
    }, mail.el, formError, btn.el);
    root.replaceChildren(authLayout(
      h('h1', null, 'Mot de passe oublié ?'),
      h('p', { class: 'lead' }, 'Saisissez votre adresse email : nous vous envoyons un lien pour choisir un nouveau mot de passe. Si vous aviez un compte avant la mise à jour, c’est aussi ici que vous définissez votre mot de passe : vos factures sont conservées.'),
      form,
      h('div', { class: 'auth-links' }, linkButton('Retour à la connexion', () => navigate('/login')))));
    mail.input.focus();
  }

  function renderSent() {
    const err = h('p', { class: 'form-error', role: 'alert' });
    const ok = h('p', { class: 'hint', role: 'status', style: { textAlign: 'center', minHeight: '22px' } });
    const resend = h('button', {
      class: 'link-btn', type: 'button', 'data-resend': '', disabled: cooldown > 0,
      onClick: async () => {
        resend.disabled = true; err.textContent = ''; ok.textContent = '';
        try { await requestPasswordReset(sentTo); startCooldown(); ok.textContent = 'E-mail renvoyé.'; }
        catch (ex) { err.textContent = messageFor(ex); resend.disabled = false; }
      },
    }, cooldown > 0 ? `Renvoyer l’e-mail (${cooldown} s)` : 'Renvoyer l’e-mail');
    root.replaceChildren(authLayout(
      h('h1', null, 'Vérifiez votre boîte e-mail'),
      h('div', { class: 'sent-to' }, icon('mail', { size: 22 }), h('span', null, sentTo)),
      h('p', { class: 'lead' }, 'Si un compte existe pour cette adresse, un e-mail de réinitialisation vient d’être envoyé. Ouvrez le lien pour choisir votre nouveau mot de passe.'),
      err, ok,
      h('div', { class: 'auth-links' },
        resend,
        linkButton('Modifier l’adresse email', () => renderForm(sentTo)),
        linkButton('Retour à la connexion', () => navigate('/login'))),
      h('p', { class: 'legal' }, 'Le lien est valable 1 heure et ne s’utilise qu’une fois.')));
  }

  renderForm();
  return { el: root, destroy: stopTimer };
}
