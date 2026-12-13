import { h } from './dom.js';

let host;

function ensureHost() {
  if (!host) {
    host = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(host);
  }
  return host;
}

/** toast('Enregistré', { type: 'success'|'error'|'info', duration: 3500, action: {label, onClick} }) */
export function toast(message, { type = 'info', duration = 3500, action } = {}) {
  const el = h('div', { class: `toast toast-${type}` },
    h('span', null, message),
    action ? h('button', { class: 'toast-action', type: 'button', onClick: () => { action.onClick(); el.remove(); } }, action.label) : null);
  ensureHost().append(el);
  if (duration > 0) setTimeout(() => el.remove(), duration);
  return el;
}
