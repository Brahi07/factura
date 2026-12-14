// Lecture vocale d'une liste de phrases (Web Speech API, gratuit, fonctionne sur Android/Chrome/Safari).
// Conçu pour la fiabilité sur mobile :
//  - une phrase = un « utterance » (Chrome Android coupe les longs textes) ;
//  - « pause » = on arrête la phrase en cours et on reprend à cette phrase (pause() natif peu fiable sur Android) ;
//  - un jeton invalide les événements tardifs d'une lecture annulée.

const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;

export const speechSupported = () => !!synth && typeof SpeechSynthesisUtterance !== 'undefined';

// Préférence de voix de l'utilisateur : UNE seule voix pour toute l'application
// (confirmation de facture, lecture des factures, conversation).
const PREF_KEY = 'factura:voice';
export function getVoicePref() {
  try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch { return {}; }
}
export function setVoicePref(pref) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify({ name: pref.name || null, rate: Number(pref.rate) || 0.92 })); } catch { /* ignore */ }
}
export function frenchVoices() {
  const voices = synth ? synth.getVoices() : [];
  return voices.filter((v) => v.lang.toLowerCase().startsWith('fr'));
}

function pickVoice(locale) {
  const voices = synth ? synth.getVoices() : [];
  const wanted = getVoicePref().name;
  if (wanted) {
    const mine = voices.find((v) => v.name === wanted);
    if (mine) return { voice: mine, hasVoices: true, hasMatch: true };
  }
  if (!voices.length) return { voice: null, hasVoices: false, hasMatch: false };
  const lang = locale.toLowerCase();
  const base = lang.split('-')[0];
  const exact = voices.filter((v) => v.lang.toLowerCase().replace('_', '-') === lang);
  const loose = voices.filter((v) => v.lang.toLowerCase().startsWith(base));
  const pool = exact.length ? exact : loose;
  // Préférer les voix locales (fonctionnent hors-ligne) et « naturelles » quand elles existent
  const ranked = [...pool].sort((a, b) => Number(b.localService) - Number(a.localService)
    || Number(/natural|neural|enhanced/i.test(b.name)) - Number(/natural|neural|enhanced/i.test(a.name)));
  return { voice: ranked[0] || null, hasVoices: true, hasMatch: pool.length > 0 };
}

/**
 * @typedef {'idle'|'playing'|'paused'|'ended'|'error'|'unsupported'} ReaderState
 */
export class SpeechReader {
  /**
   * @param {string[]} sentences
   * @param {{ locale?: string, rate?: number, onChange?: (s: {state: ReaderState, index: number, total: number, error?: string}) => void }} [opts]
   */
  constructor(sentences, opts = {}) {
    this.sentences = sentences;
    this.locale = opts.locale || 'fr-FR';
    this.rate = opts.rate || getVoicePref().rate || 0.92;
    this.onChange = opts.onChange || (() => {});
    this.state = speechSupported() ? 'idle' : 'unsupported';
    this.index = 0;
    this.token = 0;
    this.error = undefined;
  }

  _emit(state, error) {
    this.state = state;
    this.error = error;
    this.onChange({ state, index: this.index, total: this.sentences.length, error });
  }

  get noFrenchVoice() {
    const r = pickVoice(this.locale);
    return r.hasVoices && !r.hasMatch;
  }

  play() {
    if (!speechSupported()) { this._emit('unsupported'); return; }
    if (this.state === 'ended') this.index = 0;
    this._speakFrom(this.index);
  }

  pause() {
    if (this.state !== 'playing') return;
    this.token += 1; // ignore l'événement « end/error » de l'annulation
    synth.cancel();
    this._emit('paused');
  }

  resume() {
    if (this.state !== 'paused') return;
    this._speakFrom(this.index);
  }

  stop() {
    this.token += 1;
    if (synth) synth.cancel();
    this.index = 0;
    this._emit(speechSupported() ? 'idle' : 'unsupported');
  }

  restart() {
    this.token += 1;
    if (synth) synth.cancel();
    this.index = 0;
    this._speakFrom(0);
  }

  destroy() {
    this.token += 1;
    if (synth && (this.state === 'playing')) synth.cancel();
    this.onChange = () => {};
  }

  _speakFrom(i) {
    this.token += 1;
    const my = this.token;
    synth.cancel();
    this.index = i;
    this._emit('playing');
    // Petit délai : Chrome Android ignore parfois un speak() immédiatement après cancel()
    setTimeout(() => { if (my === this.token) this._next(my); }, 60);
  }

  _next(my) {
    if (my !== this.token) return;
    if (this.index >= this.sentences.length) {
      this.index = 0;
      this._emit('ended');
      return;
    }
    const u = new SpeechSynthesisUtterance(this.sentences[this.index]);
    const { voice } = pickVoice(this.locale);
    u.lang = this.locale;
    if (voice) u.voice = voice;
    u.rate = this.rate;
    u.pitch = 1;
    u.onend = () => {
      if (my !== this.token) return;
      this.index += 1;
      this._emit('playing');
      this._next(my);
    };
    u.onerror = (e) => {
      if (my !== this.token) return;
      if (e.error === 'canceled' || e.error === 'interrupted') return;
      this._emit('error', e.error || 'speech_error');
    };
    synth.speak(u);
  }
}

// Les voix se chargent de façon asynchrone sur Chrome : on les « réveille » au chargement du module.
if (synth && typeof synth.getVoices === 'function') {
  synth.getVoices();
  synth.addEventListener?.('voiceschanged', () => synth.getVoices());
}

/** Dit une phrase avec la voix de l'application ; la promesse se termine quand la phrase est finie (ou coupée). */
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
export function stopSpeaking() { current?.destroy(); current = null; if (synth) synth.cancel(); }
