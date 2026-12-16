// Bouton « Écouter la facture » + lecteur intégré (Pause, Reprendre, Arrêter, Recommencer).
// La lecture s'appuie UNIQUEMENT sur les données réelles de la facture (jamais d'interprétation).
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { getLang } from '../voice/lang/index.js';
import { SpeechReader, speechSupported } from '../voice/speak.js';
import { speedButton } from './speed-control.js';
import { spinner } from './spinner.js';

const activeReaders = new Set();

/** Arrête toute lecture en cours (changement d'écran, nouvelle lecture). */
export function stopAllReaders() {
  activeReaders.forEach((r) => r.stop());
}

/**
 * @param {() => object} getInvoice  renvoie la facture à lire (données structurées)
 * @param {{ perspective?: 'received'|'own', lang?: string, btnClass?: string }} [opts]
 */
export function listenControls(getInvoice, { perspective = 'received', lang = 'fr', btnClass = 'btn listen-btn' } = {}) {
  const L = getLang(lang);
  const root = h('div', { class: 'listen' });
  let reader = null;

  const startBtn = h('button', { class: btnClass, type: 'button', onClick: () => start() }, icon('volume', { size: 26 }), L.ui.listen);
  root.append(startBtn);

  if (!speechSupported()) {
    startBtn.disabled = true;
    root.append(h('p', { class: 'hint' }, L.ui.unsupported));
    return root;
  }

  const status = h('div', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const barFill = h('i');
  const mainBtn = h('button', { class: 'pbtn main', type: 'button' });
  const stopBtn = h('button', { class: 'pbtn', type: 'button', onClick: () => { reader?.stop(); } }, icon('square', { size: 24 }), L.ui.stop);
  const restartBtn = h('button', { class: 'pbtn', type: 'button', onClick: () => reader?.restart() }, icon('restart', { size: 24 }), L.ui.restart);
  const warn = h('p', { class: 'hint', hidden: true });
  const player = h('div', { class: 'player', hidden: true },
    status, h('div', { class: 'bar', 'aria-hidden': 'true' }, barFill),
    h('div', { class: 'ctrls' }, mainBtn, stopBtn, restartBtn), h('div', { class: 'speedrow' }, speedButton()), warn);
  root.append(player);

  const setMain = (name, label, fn) => {
    mainBtn.replaceChildren(icon(name, { size: 24 }), label);
    mainBtn.onclick = fn;
  };

  function render({ state, index, total, error, loading }) {
    const pct = total ? Math.min(100, Math.round((index / total) * 100)) : 0;
    barFill.style.width = `${state === 'ended' ? 100 : pct}%`;
    if (state === 'idle') {
      player.hidden = true; startBtn.hidden = false; return;
    }
    startBtn.hidden = true; player.hidden = false;
    if (state === 'playing') { status.replaceChildren(...(loading ? [spinner({ size: 20 }), 'Connexion lente… chargement de la voix'] : [`Lecture en cours… (${Math.min(index + 1, total)}/${total})`])); setMain('pause', L.ui.pause, () => reader.pause()); }
    else if (state === 'paused') { status.textContent = 'En pause'; setMain('play', L.ui.resume, () => reader.resume()); }
    else if (state === 'ended') { status.textContent = 'Lecture terminée'; setMain('restart', L.ui.restart, () => reader.restart()); }
    else if (state === 'error') { status.textContent = 'La lecture a échoué.'; setMain('restart', L.ui.restart, () => reader.restart()); warn.hidden = false; warn.textContent = `${L.ui.unsupported} (${error})`; }
  }

  function start() {
    reader?.destroy();
    stopAllReaders();
    let inv;
    try { inv = getInvoice(); } catch { return; }
    const sentences = L.invoiceScript(inv, { perspective });
    reader = new SpeechReader(sentences, { locale: L.locale, onChange: render });
    activeReaders.add(reader);
    if (reader.noFrenchVoice) { warn.hidden = false; warn.textContent = L.ui.noVoice; }
    reader.play();
  }

  // Nettoyage si l'élément est retiré de la page
  const mo = new MutationObserver(() => {
    if (!root.isConnected) { reader?.destroy(); if (reader) activeReaders.delete(reader); mo.disconnect(); }
  });
  queueMicrotask(() => mo.observe(document.body, { childList: true, subtree: true }));

  return root;
}
