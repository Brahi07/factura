// Inscription : nom complet, e-mail, mot de passe. Un e-mail de vérification est envoyé une seule fois.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { isEmail } from '../core/format.js';
import { messageFor } from '../core/errors.js';
import { signUp, resendVerification, checkPassword } from '../services/auth.js';
import { field, spinnerButton, authLayout, linkButton } from '../ui/auth-form.js';

const RESEND_SECONDS = 60;

export default async function signup({ navigate }) {
  const root = h('main', { class: 'screen no-nav' });
  let timer = null;
  let cooldown = 0;
  let email = '';

  function renderForm(prefill = {}) {
    const name = field('fullname', 'Nom complet', { autocomplete: 'name', maxlength: 100, required: true, placeholder: 'Ex. Ibrahim Ouédraogo', value: prefill.name || '' });
    const mail = field('email', 'Adresse email', {
      type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false',
      placeholder: 'vous@exemple.com', required: true, maxlength: 254, value: prefill.email || '',
    });
    const pw = field('password', 'Mot de passe', { type: 'password', autocomplete: 'new-password', required: true, maxlength: 72 }, { toggle: true });
    const pw2 = field('password2', 'Confirmer le mot de passe', { type: 'password', autocomplete: 'new-password', required: true, maxlength: 72 }, { toggle: true });
    const hint = h('p', { class: 'hint', style: { margin: '-6px 0 14px' } }, '8 caractères minimum, avec des lettres et au moins un chiffre.');
    const formError = h('p', { class: 'form-error', role: 'alert' });
    const btn = spinnerButton('Créer mon compte');

    const form = h('form', {
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        formError.textContent = '';
        const n = name.input.value.trim().replace(/\s+/g, ' ');
        const em = mail.input.value.trim().toLowerCase();
        if (n.length < 2) { name.fail('Indiquez votre nom complet.'); return; }
        if (!isEmail(em)) { mail.fail('Saisissez une adresse email valide.'); return; }
        const weak = checkPassword(pw.input.value, em);
        if (weak) { pw.fail(weak); return; }
        if (pw.input.value !== pw2.input.value) { pw2.fail('Les deux mots de passe ne correspondent pas.'); return; }
        btn.busy();
        try {
          await signUp({ fullName: n, email: em, password: pw.input.value });
          email = em; startCooldown(); renderSent();
        } catch (ex) {
          btn.idle();
          formError.textContent = messageFor(ex);
        }
      },
    }, name.el, mail.el, pw.el, hint, pw2.el, formError, btn.el);

    root.replaceChildren(authLayout(
      h('h1', null, 'Créer mon compte'),
      h('p', { class: 'lead' }, 'Quelques secondes suffisent. Nous vérifions votre adresse email une seule fois.'),
      form,
      h('div', { class: 'auth-links' }, linkButton('Déjà un compte ? Se connecter', () => navigate('/login')))));
    name.input.focus();
  }

  function stopTimer() { clearInterval(timer); timer = null; }
  function startCooldown() {
    cooldown = RESEND_SECONDS; stopTimer();
    timer = setInterval(() => {
      cooldown -= 1;
      const b = root.querySelector('[data-resend]');
      if (b) { b.disabled = cooldown > 0; b.textContent = cooldown > 0 ? `Renvoyer l’e-mail (${cooldown} s)` : 'Renvoyer l’e-mail'; }
      if (cooldown <= 0) stopTimer();
    }, 1000);
  }

  function renderSent() {
    const err = h('p', { class: 'form-error', role: 'alert' });
    const ok = h('p', { class: 'hint', role: 'status', style: { textAlign: 'center', minHeight: '22px' } });
    const resend = h('button', {
      class: 'link-btn', type: 'button', 'data-resend': '', disabled: cooldown > 0,
      onClick: async () => {
        resend.disabled = true; err.textContent = ''; ok.textContent = '';
        try { await resendVerification(email); startCooldown(); ok.textContent = 'E-mail de vérification renvoyé.'; }
        catch (ex) { err.textContent = messageFor(ex); resend.disabled = false; }
      },
    }, cooldown > 0 ? `Renvoyer l’e-mail (${cooldown} s)` : 'Renvoyer l’e-mail');
    root.replaceChildren(authLayout(
      h('h1', null, 'Vérifiez votre boîte e-mail'),
      h('div', { class: 'sent-to' }, icon('mail', { size: 22 }), h('span', null, email)),
      h('p', { class: 'lead' }, 'Un e-mail de vérification vient de vous être envoyé. Cliquez sur le lien qu’il contient pour activer votre compte. Vous n’aurez plus à le refaire.'),
      h('p', { class: 'hint', style: { textAlign: 'center' } }, 'Vous avez déjà un compte avec cette adresse ? Connectez-vous, ou utilisez « Mot de passe oublié ».'),
      err, ok,
      h('div', { class: 'auth-links' },
        resend,
        linkButton('Modifier l’adresse email', () => { stopTimer(); renderForm({ email }); }),
        linkButton('Retour à la connexion', () => navigate('/login'))),
      h('p', { class: 'legal' }, 'Le lien est valable 1 heure. Pensez à vérifier vos courriers indésirables.')));
  }

  renderForm();
  return { el: root, destroy: stopTimer };
}
