// Réglage de vitesse vocale réutilisable (même préférence partout : factures, assistant, messages).
import { h } from '../core/dom.js';
import { SPEEDS, getSpeed, setSpeed, nextSpeed, speedLabel, onVoicePrefChange } from '../voice/prefs.js';

/** Bouton compact « 1× » : un appui passe à la vitesse suivante (0,75 → 0,9 → 1 → 1,1 → 1,25 → 1,5 → 0,75). */
export function speedButton({ cls = 'speed-btn' } = {}) {
  const btn = h('button', { class: cls, type: 'button', 'aria-label': 'Vitesse de la voix' });
  const paint = () => { btn.textContent = `🐢 ${speedLabel(getSpeed())}`; btn.title = SPEEDS.find((s) => s.value === getSpeed())?.label || ''; };
  btn.addEventListener('click', () => { setSpeed(nextSpeed()); });
  const off = onVoicePrefChange(paint);
  const mo = new MutationObserver(() => { if (!btn.isConnected) { off(); mo.disconnect(); } });
  queueMicrotask(() => mo.observe(document.body, { childList: true, subtree: true }));
  paint();
  return btn;
}

/** Liste déroulante des 6 vitesses (écran Profil). */
export function speedSelect({ id = 'voice-rate' } = {}) {
  const sel = h('select', { class: 'input', id, 'aria-label': 'Vitesse de la voix' },
    ...SPEEDS.map((s) => h('option', { value: String(s.value), selected: s.value === getSpeed() }, `${String(s.value).replace('.', ',')}× — ${s.label}`)));
  sel.addEventListener('change', () => setSpeed(sel.value));
  return sel;
}
