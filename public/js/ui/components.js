// Composants d'interface réutilisables : barre d'onglets, feuille modale, avatar, boutons, confirmation.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { store } from '../core/store.js';
import { initials } from '../core/format.js';

export function avatar(name, url, cls = '') {
  const box = h('div', { class: `avatar ${cls}`.trim(), 'aria-hidden': 'true' });
  if (url && /^https:\/\//.test(url)) {
    const img = h('img', { src: url, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => { img.remove(); box.append(initials(name)); }, { once: true });
    box.append(img);
  } else box.append(initials(name));
  return box;
}

export function topbar(title, { onBack, actions = [] } = {}) {
  return h('header', { class: 'topbar' },
    onBack ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Retour', onClick: onBack }, icon('arrow-left')) : null,
    h('h1', null, title),
    ...actions);
}

const TABS = [
  { id: 'home', href: '#/home', label: 'Accueil', icon: 'home' },
  { id: 'history', href: '#/history', label: 'Historique', icon: 'file' },
  { id: 'messages', href: '#/messages', label: 'Messages', icon: 'message' },
  { id: 'profile', href: '#/profile', label: 'Profil', icon: 'user' },
];

export function tabbar() {
  const badge = h('span', { class: 'badge', hidden: true, 'aria-label': 'messages non lus' });
  const nav = h('nav', { class: 'tabbar', 'aria-label': 'Navigation principale' },
    ...TABS.map((t) => h('a', { class: 'tab', href: t.href, dataset: { tab: t.id } },
      icon(t.icon, { size: 26 }), t.label, t.id === 'messages' ? badge : null)));
  const sync = (n) => { badge.hidden = !n; badge.textContent = n > 99 ? '99+' : String(n); };
  sync(store.get('unread'));
  store.on('unread', sync);
  nav.setActive = (id) => nav.querySelectorAll('.tab').forEach((a) => {
    if (a.dataset.tab === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  return nav;
}

/** Feuille modale en bas d'écran. Renvoie { close, el }. */
export function openSheet(content, { onClose } = {}) {
  const previous = document.activeElement;
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'grab' }), content);
  const overlay = h('div', { class: 'overlay' }, sheet);
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
    previous?.focus?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  (sheet.querySelector('input, textarea, button') || sheet).focus?.();
  return { close, el: sheet };
}

/** Boîte de confirmation. Renvoie une promesse booléenne. */
export function confirmSheet({ title, text, confirmLabel = 'Confirmer', danger = false, cancelLabel = 'Annuler' }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } sheet.close(); };
    const sheet = openSheet(h('div', null,
      h('h2', null, title),
      text ? h('p', { class: 'hint' }, text) : null,
      h('div', { class: 'stack' },
        h('button', { class: `btn ${danger ? 'danger' : ''}`, type: 'button', onClick: () => finish(true) }, confirmLabel),
        h('button', { class: 'btn ghost', type: 'button', onClick: () => finish(false) }, cancelLabel))),
    { onClose: () => { if (!done) { done = true; resolve(false); } } });
  });
}

/** Bouton avec état « chargement » ; `fn` asynchrone. */
export function asyncButton(label, fn, { cls = 'btn', iconName } = {}) {
  const btn = h('button', { class: cls, type: 'button' });
  const idle = () => { btn.replaceChildren(...[iconName ? icon(iconName, { size: 22 }) : null, label].filter(Boolean).map((x) => (x instanceof Node ? x : document.createTextNode(x)))); };
  idle();
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.replaceChildren(h('span', { class: 'spinner' }));
    try { await fn(); } finally { btn.disabled = false; idle(); }
  });
  return btn;
}

/** Page « coque » d'un écran avec ou sans barre d'onglets. */
export function screenShell(children, { nav = true, cls = '' } = {}) {
  return h('main', { class: `screen ${nav ? '' : 'no-nav'} ${cls}`.trim() }, ...children);
}
