// Éléments communs aux écrans d'authentification (même identité visuelle que le reste de FACTURA).
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';

/** Champ de saisie avec étiquette, et pour les mots de passe un bouton « afficher / masquer ». */
export function field(id, label, props = {}, { toggle = false } = {}) {
  const input = h('input', { class: 'input', id, name: id, ...props });
  let control = input;
  if (toggle) {
    const btn = h('button', {
      class: 'pw-toggle', type: 'button', 'aria-label': 'Afficher le mot de passe', 'aria-pressed': 'false',
      onClick: () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.setAttribute('aria-pressed', String(show));
        btn.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      },
    }, icon('eye', { size: 22 }));
    control = h('div', { class: 'pw-wrap' }, input, btn);
  }
  const error = h('p', { class: 'error-text', role: 'alert' });
  input.addEventListener('input', () => { error.textContent = ''; input.classList.remove('invalid'); });
  return {
    input,
    el: h('div', { class: 'field' }, h('label', { for: id }, label), control, error),
    fail(msg) { error.textContent = msg; input.classList.add('invalid'); input.focus(); },
  };
}

export const spinnerButton = (label) => {
  const btn = h('button', { class: 'btn', type: 'submit' }, label);
  return {
    el: btn,
    busy() { btn.disabled = true; btn.replaceChildren(h('span', { class: 'spinner' })); },
    idle() { btn.disabled = false; btn.replaceChildren(label); },
  };
};

export const authLayout = (...children) => h('div', { class: 'auth' }, h('div', { class: 'logo' }, 'FACTURA'), ...children);
export const linkButton = (label, onClick, extra = {}) => h('button', { class: 'link-btn', type: 'button', onClick, ...extra }, label);
