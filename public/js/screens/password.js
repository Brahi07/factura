// Définir un nouveau mot de passe : après le lien « Mot de passe oublié » (/reset-password),
// ou depuis le Profil pour un utilisateur connecté (/password), par exemple un ancien utilisateur sans mot de passe.
import { h } from '../core/dom.js';
import { messageFor } from '../core/errors.js';
import { toast } from '../core/toast.js';
import { currentUser, updatePassword, checkPassword, endRecovery, signOut } from '../services/auth.js';
import { field, spinnerButton, authLayout, linkButton } from '../ui/auth-form.js';

export default async function password({ navigate }) {
  const recovery = location.hash.startsWith('#/reset-password');
  const user = currentUser();
  const pw = field('password', 'Nouveau mot de passe', { type: 'password', autocomplete: 'new-password', required: true, maxlength: 72 }, { toggle: true });
  const pw2 = field('password2', 'Confirmer le mot de passe', { type: 'password', autocomplete: 'new-password', required: true, maxlength: 72 }, { toggle: true });
  const formError = h('p', { class: 'form-error', role: 'alert' });
  const btn = spinnerButton('Enregistrer le mot de passe');
  const form = h('form', {
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault(); formError.textContent = '';
      const weak = checkPassword(pw.input.value, user?.email || '');
      if (weak) { pw.fail(weak); return; }
      if (pw.input.value !== pw2.input.value) { pw2.fail('Les deux mots de passe ne correspondent pas.'); return; }
      btn.busy();
      try {
        await updatePassword(pw.input.value);
        endRecovery();
        toast('Mot de passe enregistré.', { type: 'success' });
        navigate('/home', { replace: true });
      } catch (ex) { btn.idle(); formError.textContent = messageFor(ex); }
    },
  }, pw.el, pw2.el, formError, btn.el);

  const el = h('main', { class: 'screen no-nav' }, authLayout(
    h('h1', null, recovery ? 'Nouveau mot de passe' : 'Mot de passe'),
    h('p', { class: 'lead' }, recovery
      ? `Choisissez le mot de passe de ${user?.email || 'votre compte'}. Vous l’utiliserez pour vous connecter.`
      : 'Définissez ou changez votre mot de passe. Il remplace la connexion par lien reçu par e-mail.'),
    form,
    h('div', { class: 'auth-links' }, recovery
      ? linkButton('Annuler', async () => { endRecovery(); await signOut(); })
      : linkButton('Retour au profil', () => navigate('/profile')))));
  queueMicrotask(() => pw.input.focus());
  return { el };
}
