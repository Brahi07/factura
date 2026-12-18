// MOTEUR VOCAL UNIQUE de FACTURA. Tout ce qui parle (confirmation de facture, lecture des factures, messages,
// assistant vocal, profil) passe par ici : même voix, même vitesse, même cache, même gestion d'erreurs.
//  1) voix naturelle ECHO PIPER (Siwis) quand le service répond (audio WAV mis en cache sur l'appareil) ;
//  2) sinon voix de l'appareil (Web Speech API) : reprise automatique, sans bloquer l'application.
// Vitesse : lecture audio à vitesse variable avec conservation de la hauteur (preservesPitch) pour Piper,
// paramètre « rate » natif pour la voix de l'appareil. Le changement de vitesse s'applique en direct.
import { getVoicePref, setVoicePref, getSpeed, onVoicePrefChange } from './prefs.js';
import * as piper from './piper.js';
import { toSegments } from './tts-text.js';

export { getVoicePref, setVoicePref };
const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
const deviceSupported = () => !!synth && typeof SpeechSynthesisUtterance !== 'undefined';
export const speechSupported = () => deviceSupported() || piper.isConfigured();
export const naturalVoiceConfigured = () => piper.isConfigured();
export const naturalVoiceAvailable = () => piper.isAvailable();

export function frenchVoices() {
  const voices = synth ? synth.getVoices() : [];
  return voices.filter((v) => v.lang.toLowerCase().startsWith('fr'));
}

const wantsPiper = () => piper.isAvailable() && (getVoicePref().name === null || getVoicePref().name === 'piper');

function pickDeviceVoice(locale) {
  const voices = synth ? synth.getVoices() : [];
  const wanted = getVoicePref().name;
  if (wanted && wanted !== 'piper') {
    const mine = voices.find((v) => v.name === wanted);
    if (mine) return { voice: mine, hasVoices: true, hasMatch: true };
  }
  if (!voices.length) return { voice: null, hasVoices: false, hasMatch: false };
  const lang = locale.toLowerCase();
  const base = lang.split('-')[0];
  const exact = voices.filter((v) => v.lang.toLowerCase().replace('_', '-') === lang);
  const loose = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  const pool = exact.length ? exact : loose;
  const ranked = [...pool].sort((a, b) => Number(b.localService) - Number(a.localService)
    || Number(/natural|neural|enhanced/i.test(b.name)) - Number(/natural|neural|enhanced/i.test(a.name)));
  return { voice: ranked[0] || null, hasVoices: true, hasMatch: pool.length > 0 };
}

// ---------- lecteur audio partagé (un seul élément : peu de mémoire, déverrouillé une fois pour iOS) ----------
let audioEl = null;
let unlocked = false;
let objectUrl = null;
function silentWav() {
  const n = 800; const b = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true);
  b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  w(36, 'data'); b.setUint32(40, n * 2, true);
  return new Blob([b], { type: 'audio/wav' });
}
function getAudio() {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.preload = 'auto';
    audioEl.preservesPitch = true; audioEl.mozPreservesPitch = true; audioEl.webkitPreservesPitch = true;
  }
  return audioEl;
}
/** À appeler dans un geste de l'utilisateur (clic) : autorise ensuite la lecture asynchrone (iOS/Android). */
export function unlockAudio() {
  if (unlocked || typeof Audio === 'undefined' || !piper.isConfigured()) return;
  unlocked = true;
  try {
    const a = getAudio();
    const url = URL.createObjectURL(silentWav());
    a.src = url; a.volume = 0;
    a.play().then(() => { a.pause(); a.volume = 1; URL.revokeObjectURL(url); }).catch(() => { unlocked = false; a.volume = 1; URL.revokeObjectURL(url); });
  } catch { unlocked = false; }
}
onVoicePrefChange(({ rate }) => { if (audioEl && !audioEl.paused) { audioEl.defaultPlaybackRate = rate; audioEl.playbackRate = rate; } });

function playBlob(blob, onEnd, onFail, { onProgress, onLoading } = {}) {
  const a = getAudio();
  let over = false;
  const cleanup = () => { a.onended = null; a.onerror = null; a.ontimeupdate = null; a.onwaiting = null; a.onplaying = null; };
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = URL.createObjectURL(blob);
  a.onended = () => { if (over) return; over = true; cleanup(); onEnd(); };
  a.onerror = () => { if (over) return; over = true; cleanup(); onFail(); };
  a.ontimeupdate = () => { if (a.duration > 0) onProgress?.(Math.min(1, a.currentTime / a.duration)); };
  a.onwaiting = () => onLoading?.(true);   // le flux manque de données : le cercle reste visible
  a.onplaying = () => onLoading?.(false);  // les données sont revenues : la lecture reprend toute seule
  a.src = objectUrl;
  const rate = getSpeed();
  a.defaultPlaybackRate = rate; a.playbackRate = rate;
  a.play().catch(() => { if (over) return; over = true; cleanup(); onFail(); });
  return () => { over = true; cleanup(); try { a.pause(); } catch { /* ignore */ } };
}

function speakDevice(text, locale, onEnd, onError, onProgress) {
  if (!deviceSupported()) { onError('unsupported'); return () => {}; }
  const u = new SpeechSynthesisUtterance(text);
  const { voice } = pickDeviceVoice(locale);
  u.lang = locale; if (voice) u.voice = voice;
  u.rate = getSpeed(); u.pitch = 1;
  u.onboundary = (e) => { if (text.length) onProgress?.(Math.min(1, e.charIndex / text.length)); };
  u.onend = () => onEnd();
  u.onerror = (e) => { if (e.error === 'canceled' || e.error === 'interrupted') return; onError(e.error || 'speech_error'); };
  synth.speak(u);
  return () => { try { synth.cancel(); } catch { /* ignore */ } };
}

/** Lit UN segment. Renvoie une fonction d'annulation. Ne lève jamais d'exception. */
function speakSegment(text, { locale, prefetch, onEnd, onError, onLoading, onProgress }) {
  let done = false; let stop = null;
  const finish = (fn, arg) => { if (done) return; done = true; fn(arg); };
  const useDevice = () => { if (!done) stop = speakDevice(text, locale, () => finish(onEnd), (e) => finish(onError, e), onProgress); };
  if (!wantsPiper()) { useDevice(); } else {
    const slow = setTimeout(() => { if (!done) onLoading?.(true); }, 350); // connexion lente : le cercle tourne
    piper.get(text, { waitMs: piper.settings.stallMs }).then((blob) => {
      clearTimeout(slow); onLoading?.(false);
      if (done) return;
      if (!blob) { useDevice(); return; }
      piper.prefetch(prefetch);
      stop = playBlob(blob, () => finish(onEnd), () => { if (!done) useDevice(); }, { onProgress, onLoading });
    });
    piper.prefetch(prefetch);
  }
  return () => { done = true; onLoading?.(false); try { stop?.(); } catch { /* ignore */ } };
}

/** @typedef {'idle'|'playing'|'paused'|'ended'|'error'|'unsupported'} ReaderState */
export class SpeechReader {
  /** @param {string[]} sentences @param {{ locale?: string, onChange?: Function }} [opts] */
  constructor(sentences, opts = {}) {
    this.sentences = toSegments(sentences);
    this.locale = opts.locale || 'fr-FR';
    this.onChange = opts.onChange || (() => {});
    this.state = speechSupported() ? 'idle' : 'unsupported';
    this.index = 0; this.token = 0; this.error = undefined; this.cancelCur = null; this.loading = false; this.fraction = 0;
  }

  _emit(state, error) {
    this.state = state; this.error = error;
    this.onChange({ state, index: this.index, total: this.sentences.length, error, loading: this.loading && state === 'playing', fraction: this.fraction });
  }

  get noFrenchVoice() {
    if (wantsPiper()) return false;
    const r = pickDeviceVoice(this.locale);
    return r.hasVoices && !r.hasMatch;
  }

  _halt() { this.loading = false; this.fraction = 0; this.token += 1; try { this.cancelCur?.(); } catch { /* ignore */ } this.cancelCur = null; if (synth) synth.cancel(); }

  play() {
    if (!speechSupported()) { this._emit('unsupported'); return; }
    unlockAudio();
    if (this.state === 'ended') this.index = 0;
    this._speakFrom(this.index);
  }
  pause() { if (this.state !== 'playing') return; this._halt(); this._emit('paused'); }
  resume() { if (this.state !== 'paused') return; unlockAudio(); this._speakFrom(this.index); }
  stop() { this._halt(); this.index = 0; this._emit(speechSupported() ? 'idle' : 'unsupported'); }
  restart() { unlockAudio(); this._halt(); this.index = 0; this._speakFrom(0); }
  destroy() { if (this.state === 'playing') this._halt(); else this.token += 1; this.onChange = () => {}; }

  _speakFrom(i) {
    this._halt();
    const my = this.token;
    this.index = i;
    this._emit('playing');
    if (wantsPiper()) {
      // Pré-chargement : on prépare les 2 premiers segments AVANT de parler (cercle d'attente visible), puis la lecture démarre.
      this.loading = true; this._emit('playing');
      piper.ready(this.sentences.slice(i, i + 2)).then(() => { if (my !== this.token) return; this.loading = false; this._next(my); });
      return;
    }
    setTimeout(() => { if (my === this.token) this._next(my); }, 60); // Chrome Android ignore un speak() collé à un cancel()
  }

  _next(my) {
    if (my !== this.token) return;
    if (this.index >= this.sentences.length) { this.index = 0; this._emit('ended'); return; }
    this.cancelCur = speakSegment(this.sentences[this.index], {
      locale: this.locale,
      prefetch: this.sentences.slice(this.index + 1, this.index + 3), // fenêtre glissante : 2 segments d'avance, pas toute la facture
      onEnd: () => { if (my !== this.token) return; this.index += 1; this.fraction = 0; this._emit('playing'); this._next(my); },
      onProgress: (f) => { if (my !== this.token) return; this.fraction = f; this._emit(this.state); },
      onError: (e) => { if (my !== this.token) return; this._emit('error', e); },
      onLoading: (b) => { if (my !== this.token || this.loading === b) return; this.loading = b; this._emit(this.state); },
    });
  }
}

if (synth && typeof synth.getVoices === 'function') {
  synth.getVoices();
  synth.addEventListener?.('voiceschanged', () => synth.getVoices());
}
piper.warmUp();

/** Dit un texte avec la voix de l'application ; la promesse se termine quand c'est fini (ou coupé). */
let current = null;
export function say(text, opts = {}) {
  current?.destroy();
  if (!speechSupported() || !text) return Promise.resolve('unsupported');
  return new Promise((resolve) => {
    const r = new SpeechReader([text], { ...opts, onChange: (st) => {
      if (st.state === 'ended' || st.state === 'error') { if (current === r) current = null; resolve(st.state); }
    } });
    current = r;
    r.play();
  });
}
export function stopSpeaking() { current?.destroy(); current = null; if (synth) synth.cancel(); try { audioEl?.pause(); } catch { /* ignore */ } }
export { clearAudioCache } from './piper.js';
