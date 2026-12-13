// Écran de verrouillage par code PIN (superposé à l'application).
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { verifyPin, lockoutRemainingMs } from '../services/pin.js';
import { signOut } from '../services/auth.js';

export function showLock(onUnlock) {
  let entered = '';
  const dots = h('div', { class: 'dots', 'aria-hidden': 'true' }, ...[0, 1, 2, 3, 4, 5].map(() => h('i')));
  const msg = h('p', { class: 'error-text', role: 'alert', style: { minHeight: '22px', textAlign: 'center' } });
  const info = h('p', { class: 'hint' }, 'Saisissez votre code PIN');
  let busy = false;

  function paint() {
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i < entered.length));
  }

  async function submit() {
    if (busy || entered.length < 4) return;
    busy = true;
    const r = await verifyPin(entered);
    busy = false;
    entered = ''; paint();
    if (r.ok) { overlay.remove(); onUnlock(); return; }
    if (r.wipe) { overlay.remove(); await signOut(); onUnlock(); return; }
    if (r.waitMs) msg.textContent = `Trop d’essais. Réessayez dans ${Math.ceil(r.waitMs / 1000)} s.`;
    else msg.textContent = 'Code incorrect.';
    if (r.left !== undefined && r.left <= 3) msg.textContent += ` (${r.left} essai${r.left > 1 ? 's' : ''} avant effacement des données locales)`;
  }

  function press(d) {
    if (lockoutRemainingMs() > 0) { msg.textContent = `Patientez ${Math.ceil(lockoutRemainingMs() / 1000)} s.`; return; }
    msg.textContent = '';
    if (entered.length < 6) entered += d;
    paint();
    if (entered.length === 6) submit();
  }

  const key = (label, fn, cls = '') => h('button', { type: 'button', class: cls, onClick: fn, 'aria-label': typeof label === 'string' ? label : 'Effacer' }, label);
  const pad = h('div', { class: 'pad' },
    ...'123456789'.split('').map((d) => key(d, () => press(d))),
    key(h('span', null, ' '), () => {}, 'ghost'),
    key('0', () => press('0')),
    key(icon('delete', { size: 28 }), () => { entered = entered.slice(0, -1); paint(); }));

  const overlay = h('div', { class: 'lock', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Application verrouillée' },
    h('div', { class: 'logo small' }, 'FACTURA'),
    icon('lock', { size: 30, class: 'lock-ic' }),
    info, dots, msg, pad,
    h('button', { class: 'btn small outline', type: 'button', onClick: () => { entered.length >= 4 ? submit() : (msg.textContent = '4 chiffres minimum.'); } }, 'Valider'),
    h('button', { class: 'btn ghost small', type: 'button', onClick: async () => { overlay.remove(); await signOut(); onUnlock(); } }, 'Code oublié ? Se déconnecter'));
  document.body.append(overlay);
}
