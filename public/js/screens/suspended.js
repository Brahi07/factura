// Écran affiché à un compte suspendu : aucune utilisation possible, seule la déconnexion reste.
import { h } from '../core/dom.js';
import { store } from '../core/store.js';
import { signOut } from '../services/auth.js';

export default async function suspended() {
  const p = store.get('profile') || {};
  return { el: h('main', { class: 'screen no-nav setup' },
    h('div', { class: 'logo small' }, 'FACTURA'),
    h('h1', { style: { marginTop: '24px' }, id: 'suspended-title' }, 'Compte suspendu'),
    h('p', { class: 'hint' }, 'Votre compte a été suspendu par l’administrateur. Vos factures sont conservées.'),
    p.suspended_reason ? h('p', null, `Motif : ${p.suspended_reason}`) : null,
    h('p', { class: 'hint' }, 'Contactez l’administrateur de FACTURA pour demander la réactivation.'),
    h('button', { class: 'btn', type: 'button', onClick: () => signOut() }, 'Se déconnecter')) };
}
