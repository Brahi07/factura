// Reconnaissance vocale pour la création de facture (Web Speech API).
// Chrome/Android envoie l'audio au service de reconnaissance du navigateur : on le précise à l'utilisateur
// dans la politique de confidentialité. Si l'API est absente (Firefox, certains iPhone), l'interface
// propose la saisie au clavier de la même phrase.

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : undefined;

export const recognitionSupported = () => !!SR;

export class DictationSession {
  /**
   * @param {{ lang?: string, onText?: (finalText: string, interim: string) => void,
   *           onState?: (s: 'idle'|'listening'|'paused') => void, onError?: (code: string) => void }} opts
   */
  constructor(opts = {}) {
    this.lang = opts.lang || 'fr-FR';
    this.onText = opts.onText || (() => {});
    this.onState = opts.onState || (() => {});
    this.onError = opts.onError || (() => {});
    this.state = 'idle';
    this.finalText = '';
    this.interim = '';
    this.wanted = false; // l'utilisateur veut écouter (même si le navigateur coupe après un silence)
    this.rec = null;
    this.restarts = 0;
  }

  _setState(s) { this.state = s; this.onState(s); }

  _build() {
    const rec = new SR();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const r = ev.results[i];
        const txt = r[0].transcript;
        if (r.isFinal) this.finalText = `${this.finalText} ${txt}`.trim();
        else interim += txt;
      }
      this.interim = interim;
      this.onText(this.finalText, this.interim);
    };
    rec.onerror = (ev) => {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return; // normal : on relance dans onend
      this.wanted = false;
      this.onError(ev.error);
    };
    rec.onend = () => {
      // Chrome arrête la session après quelques secondes de silence : on la relance tant que voulu.
      if (this.wanted && this.restarts < 40) {
        this.restarts += 1;
        try { rec.start(); } catch { /* déjà démarrée */ }
      } else if (this.state === 'listening') {
        this._setState('idle');
      }
    };
    return rec;
  }

  start() {
    if (!SR) { this.onError('unsupported'); return; }
    this.wanted = true;
    this.restarts = 0;
    this.rec = this._build();
    try {
      this.rec.start();
      this._setState('listening');
    } catch (e) {
      this.wanted = false;
      this.onError('start_failed');
    }
  }

  pause() {
    this.wanted = false;
    try { this.rec?.stop(); } catch { /* ignore */ }
    this.interim = '';
    this.onText(this.finalText, '');
    this._setState('paused');
  }

  resume() {
    this.start();
  }

  /** Termine et renvoie le texte final (y compris le dernier fragment provisoire). */
  finish() {
    this.wanted = false;
    try { this.rec?.stop(); } catch { /* ignore */ }
    const text = `${this.finalText} ${this.interim}`.trim();
    this._setState('idle');
    return text;
  }

  cancel() {
    this.wanted = false;
    try { this.rec?.abort(); } catch { /* ignore */ }
    this.finalText = '';
    this.interim = '';
    this._setState('idle');
  }
}

/**
 * Écoute UNE réponse courte (« C'est bon », « Le prix du ciment est 6000 »…).
 * Renvoie { text } ou { error } ; `cancel()` arrête l'écoute.
 */
export function listenOnce({ lang = 'fr-FR', timeoutMs = 12000 } = {}) {
  let rec = null; let done = false; let finish;
  const promise = new Promise((resolve) => {
    finish = (v) => { if (done) return; done = true; clearTimeout(timer); try { rec?.abort(); } catch { /* ignore */ } resolve(v); };
    if (!SR) { resolve({ error: 'unsupported' }); done = true; return; }
    rec = new SR();
    rec.lang = lang; rec.continuous = false; rec.interimResults = false; rec.maxAlternatives = 1;
    let heard = '';
    rec.onresult = (ev) => { for (let i = ev.resultIndex; i < ev.results.length; i += 1) if (ev.results[i].isFinal) heard = `${heard} ${ev.results[i][0].transcript}`.trim(); };
    rec.onerror = (ev) => finish({ error: ev.error === 'no-speech' ? 'silence' : ev.error });
    rec.onend = () => finish(heard ? { text: heard } : { error: 'silence' });
    try { rec.start(); } catch { finish({ error: 'start_failed' }); }
  });
  const timer = setTimeout(() => finish({ error: 'silence' }), timeoutMs);
  promise.cancel = () => finish({ error: 'cancelled' });
  return promise;
}
