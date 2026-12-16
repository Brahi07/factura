// Connexion : e-mail + mot de passe. Aucun e-mail n'est envoyé à la connexion.
import { h } from '../core/dom.js';
import { themeText } from '../services/theme.js';
import { isEmail } from '../core/format.js';
import { messageFor } from '../core/errors.js';
import { store } from '../core/store.js';
import { signIn, resendVerification } from '../services/auth.js';
import { field, spinnerButton, authLayout, linkButton } from '../ui/auth-form.js';

export default async function login({ navigate }) {
  const root = h('main', { class: 'screen no-nav' });
  const notice = store.get('authNotice') || '';
  const linkError = store.get('authError') || '';
  store.set('authNotice', null); store.set('authError', null);

  const email = field('email', 'Adresse email', {
    type: 'email', autocomplete: 'username', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false',
    placeholder: 'vous@exemple.com', required: true, maxlength: 254,
  });
  const password = field('password', 'Mot de passe', { type: 'password', autocomplete: 'current-password', required: true, maxlength: 72 }, { toggle: true });
  const btn = spinnerButton('Se connecter');
  const formError = h('p', { class: 'form-error', role: 'alert' }, linkError);
  const extra = h('div', { class: 'auth-links' });
  let unverifiedEmail = '';

  function showResend() {
    const status = h('p', { class: 'hint', role: 'status', style: { textAlign: 'center' } });
    extra.replaceChildren(
      linkButton('Renvoyer l’e-mail de vérification', async (e) => {
        e.currentTarget.disabled = true;
        try { await resendVerification(unverifiedEmail); status.textContent = 'E-mail de vérification renvoyé. Consultez votre boîte e-mail.'; }
        catch (ex) { status.textContent = messageFor(ex); e.currentTarget.disabled = false; }
      }), status);
  }

  const form = h('form', {
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      formError.textContent = ''; extra.replaceChildren();
      const em = email.input.value.trim().toLowerCase();
      if (!isEmail(em)) { email.fail('Saisissez une adresse email valide.'); return; }
      if (!password.input.value) { password.fail('Saisissez votre mot de passe.'); return; }
      btn.busy();
      try {
        await signIn(em, password.input.value);
        // la session est publiée : main.js redirige vers l'accueil (ou l'onboarding)
      } catch (ex) {
        btn.idle();
        password.input.value = '';
        if (ex.code === 'email_not_confirmed') { unverifiedEmail = em; formError.textContent = messageFor(ex); showResend(); }
        else if (ex.code === 'invalid_credentials' || ex.status === 400) {
          formError.textContent = messageFor({ code: 'invalid_credentials' });
          extra.replaceChildren(h('p', { class: 'hint', style: { textAlign: 'center' } }, 'Vous aviez déjà un compte avant la mise à jour ? Utilisez « Mot de passe oublié » pour choisir votre mot de passe : vos factures sont conservées.'));
        } else formError.textContent = messageFor(ex);
      }
    },
  }, email.el, password.el, formError, btn.el);

  root.replaceChildren(authLayout(
    h('h1', null, 'Bon retour 👋'),
    h('p', { class: 'lead' }, themeText('welcome_text', 'Connectez-vous avec votre adresse email et votre mot de passe.')),
    notice ? h('div', { class: 'notice', role: 'status' }, notice) : null,
    form,
    extra,
    h('div', { class: 'auth-links' },
      linkButton('Mot de passe oublié ?', () => navigate('/forgot')),
      linkButton('Pas encore de compte ? S’inscrire', () => navigate('/signup'))),
    h('p', { class: 'legal' }, 'Votre appareil reste connecté. Vos factures sont privées et protégées.')));
  queueMicrotask(() => email.input.focus());
  return { el: root };
}
