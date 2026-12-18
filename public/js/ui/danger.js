// Actions sensibles (déconnexion, suppression de compte / facture / produit) :
// petites icônes discrètes, jamais exécutées au premier appui, confirmation parlée (utile si l'on ne sait pas lire),
// et le choix SÛR (« garder ») est toujours le grand bouton ; le choix destructeur est petit.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { openSheet, confirmSheet } from './components.js';
import { say, stopSpeaking, unlockAudio } from '../voice/speak.js';
import { progressRing } from './listen-controls.js';

/** Petite icône discrète (≈ 34 px, sans grande zone cliquable autour). tone : 'quiet' (gris) | 'red'. */
export function dangerIcon({ name, label, onClick, tone = 'quiet', size = 18, dataAct }) {
  const props = { class: `danger-mini ${tone}`, type: 'button', 'aria-label': label, title: label, onClick };
  if (dataAct) props['data-act'] = dataAct;
  return h('button', props, icon(name, { size }));
}

const speak = (text) => { try { unlockAudio(); if (text) say(text); } catch { /* pas de voix : le texte reste affiché */ } };

/** Déconnexion : un niveau de confirmation (rien n'est perdu), avec une courte phrase parlée. */
export async function confirmLogout() {
  speak('Vous allez quitter votre compte. Vos factures sont conservées.');
  const ok = await confirmSheet({ title: 'Se déconnecter ?', text: 'Vos factures sont conservées. Vous pourrez revenir avec votre email et votre mot de passe.', confirmLabel: 'Se déconnecter' });
  stopSpeaking();
  return ok;
}

/** Confirmation d'une action qui fait perdre des données. Le grand bouton = GARDER ; le petit bouton = supprimer. */
export function confirmDanger({ title, text, voice, yesLabel = 'Supprimer', yesIcon = 'trash', noLabel = 'Non, garder' }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; stopSpeaking(); sheet.close(); resolve(v); };
    const no = h('button', { class: 'btn', type: 'button', 'data-act': 'keep', onClick: () => finish(false) }, icon('check', { size: 22 }), noLabel);
    const yes = h('button', { class: 'danger-yes', type: 'button', 'data-act': 'confirm', onClick: () => finish(true) }, icon(yesIcon, { size: 16 }), yesLabel);
    const sheet = openSheet(h('div', null, h('h2', null, title), text ? h('p', { class: 'hint' }, text) : null,
      h('div', { class: 'stack' }, no, h('div', { class: 'danger-yes-row' }, yes))),
    { onClose: () => { if (!done) { done = true; stopSpeaking(); resolve(false); } } });
    speak(voice || title);
  });
}

/** Validation par MAINTIEN du doigt (≈ 2,5 s) : impossible par un appui accidentel, sans rien avoir à lire ni écrire. */
export function confirmHold({ title, voice, holdMs = 2500, noLabel = 'Non, garder mon compte' }) {
  return new Promise((resolve) => {
    let done = false; let raf = 0; let t0 = 0;
    const ring = progressRing();
    const finish = (v) => { if (done) return; done = true; cancelAnimationFrame(raf); stopSpeaking(); sheet.close(); resolve(v); };
    const tick = () => {
      const f = Math.min(1, (performance.now() - t0) / holdMs);
      ring.set(f, false);
      if (f >= 1) { finish(true); return; }
      raf = requestAnimationFrame(tick);
    };
    const begin = () => { if (done || t0) return; t0 = performance.now(); raf = requestAnimationFrame(tick); };
    const end = () => { if (done) return; cancelAnimationFrame(raf); t0 = 0; ring.set(0, false); };
    const hold = h('button', { class: 'hold-btn', type: 'button', id: 'hold-delete', 'aria-label': 'Maintenez appuyé pour supprimer définitivement' }, ring.el, h('span', { class: 'hold-ic' }, icon('trash', { size: 30 })));
    ['pointerdown'].forEach((e) => hold.addEventListener(e, (ev) => { ev.preventDefault(); begin(); }));
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((e) => hold.addEventListener(e, end));
    hold.addEventListener('keydown', (ev) => { if ((ev.key === ' ' || ev.key === 'Enter') && !ev.repeat) { ev.preventDefault(); begin(); } });
    hold.addEventListener('keyup', end);
    hold.addEventListener('contextmenu', (ev) => ev.preventDefault());
    const no = h('button', { class: 'btn', type: 'button', 'data-act': 'keep', onClick: () => finish(false) }, icon('check', { size: 22 }), noLabel);
    const sheet = openSheet(h('div', { class: 'hold-box' }, h('h2', null, title),
      h('p', { class: 'hint' }, 'Gardez le doigt appuyé sur le bouton rouge.'), hold, h('div', { style: { height: '8px' } }), no),
    { onClose: () => { if (!done) { done = true; cancelAnimationFrame(raf); stopSpeaking(); resolve(false); } } });
    speak(voice || title);
  });
}

/** Suppression du compte : deux validations distinctes, toutes deux parlées. Renvoie true seulement si les deux sont franchies. */
export async function confirmDeleteAccount() {
  const first = await confirmDanger({
    title: 'Supprimer votre compte ?',
    text: 'Vos factures, vos conversations et vos données seront effacées pour toujours.',
    voice: 'Attention. Vous allez supprimer votre compte. Toutes vos factures seront perdues pour toujours.',
    yesLabel: 'Oui, continuer', yesIcon: 'user-x', noLabel: 'Non, garder mon compte',
  });
  if (!first) return false;
  return confirmHold({ title: 'Dernière validation', voice: 'Dernière validation. Pour supprimer votre compte, gardez le doigt appuyé sur le bouton rouge.' });
}
