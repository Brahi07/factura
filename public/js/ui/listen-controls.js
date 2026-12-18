// Bouton « Écouter la facture » + lecteur intégré (Pause, Reprendre, Arrêter, Recommencer).
// La lecture s'appuie UNIQUEMENT sur les données réelles de la facture (jamais d'interprétation).
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { getLang } from '../voice/lang/index.js';
import { SpeechReader, speechSupported } from '../voice/speak.js';
import { speedButton } from './speed-control.js';

const activeReaders = new Set();
const NS = 'http://www.w3.org/2000/svg';
const CIRC = 2 * Math.PI * 18;

/** Barre circulaire discrète : progresse pendant la lecture, tourne pendant l'attente de l'audio. */
export function progressRing() {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 44 44'); svg.setAttribute('class', 'ring'); svg.setAttribute('aria-hidden', 'true');
  const mk = (cls) => { const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', '22'); c.setAttribute('cy', '22'); c.setAttribute('r', '18'); c.setAttribute('fill', 'none'); c.setAttribute('stroke-width', '5'); c.setAttribute('class', cls); return c; };
  const arc = mk('arc');
  arc.setAttribute('stroke-linecap', 'round'); arc.setAttribute('stroke-dasharray', `${CIRC}`); arc.setAttribute('stroke-dashoffset', `${CIRC}`);
  svg.append(mk('track'), arc);
  return {
    el: svg,
    set(fraction, loading) {
      svg.classList.toggle('loading', !!loading);
      if (loading) { arc.setAttribute('stroke-dasharray', `${CIRC * 0.28} ${CIRC}`); arc.setAttribute('stroke-dashoffset', '0'); return; }
      const f = Math.max(0, Math.min(1, fraction || 0));
      arc.setAttribute('stroke-dasharray', `${CIRC}`); arc.setAttribute('stroke-dashoffset', `${CIRC * (1 - f)}`);
    },
  };
}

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

  const status = h('div', { class: 'status sr-only', role: 'status', 'aria-live': 'polite' }); // lu par les lecteurs d'écran seulement : la barre circulaire suffit à l'écran
  const ring = progressRing();
  const mainBtn = h('button', { class: 'pbtn main', type: 'button' });
  const stopBtn = h('button', { class: 'pbtn', type: 'button', onClick: () => { reader?.stop(); } }, icon('square', { size: 24 }), L.ui.stop);
  const restartBtn = h('button', { class: 'pbtn', type: 'button', onClick: () => reader?.restart() }, icon('restart', { size: 24 }), L.ui.restart);
  const warn = h('p', { class: 'hint', hidden: true });
  const player = h('div', { class: 'player', hidden: true },
    h('div', { class: 'ringwrap' }, ring.el), status,
    h('div', { class: 'ctrls' }, mainBtn, stopBtn, restartBtn), h('div', { class: 'speedrow' }, speedButton()), warn);
  root.append(player);

  const setMain = (name, label, fn) => {
    mainBtn.replaceChildren(icon(name, { size: 24 }), label);
    mainBtn.onclick = fn;
  };

  function render({ state, index, total, error, loading, fraction }) {
    ring.set(state === 'ended' ? 1 : total ? (index + (fraction || 0)) / total : 0, loading && state === 'playing');
    if (state === 'idle') {
      player.hidden = true; startBtn.hidden = false; return;
    }
    startBtn.hidden = true; player.hidden = false;
    if (state === 'playing') { status.textContent = loading ? 'Chargement' : 'Lecture en cours'; setMain('pause', L.ui.pause, () => reader.pause()); }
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
