// Reconnaissance vocale pour la création de facture (Web Speech API).
// Chrome/Android envoie l'audio au service de reconnaissance du navigateur : on le précise à l'utilisateur
// dans la politique de confidentialité. Si l'API est absente (Firefox, certains iPhone), l'interface
// propose la saisie au clavier de la même phrase.

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : undefined;

export const recognitionSupported = () => !!SR;

export class DictationSession {
  /**
   * États : 'idle' | 'listening' (micro actif) | 'finalizing' (micro coupé, la reconnaissance traite encore les dernières
   * paroles) | 'paused' (TERMINÉ : événement de fin reçu, résultat définitif complet) | 'error' (résultat incomplet).
   * Le résultat n'est utilisable (`ready`) que dans l'état 'paused' : jamais sur un délai fixe ni sur le simple arrêt du micro.
   * @param {{ lang?: string, finalizeTimeoutMs?: number, onText?: (finalText: string, interim: string) => void,
   *           onState?: (s: string) => void, onError?: (code: string) => void }} opts
   */
  constructor(opts = {}) {
    this.lang = opts.lang || 'fr-FR';
    this.finalizeTimeoutMs = opts.finalizeTimeoutMs ?? 10000; // filet de sécurité : si l'événement de fin n'arrive jamais -> erreur (pas de résultat partiel)
    this.onText = opts.onText || (() => {});
    this.onState = opts.onState || (() => {});
    this.onError = opts.onError || (() => {});
    this.state = 'idle';
    this.finalText = '';
    this.interim = '';
    this.complete = false; // vrai uniquement après l'événement de fin ET réception des derniers résultats
    this.wanted = false; // l'utilisateur veut écouter (même si le navigateur coupe après un silence)
    this.rec = null;
    this.restarts = 0;
    this._timer = null;
  }

  _setState(s) { this.state = s; this.onState(s); }
  get ready() { return this.state === 'paused' && this.complete; }

  _clearTimer() { if (this._timer) { clearTimeout(this._timer); this._timer = null; } }

  /** Événement de fin reçu : plus aucun résultat ne peut arriver, ce qui reste est définitif. */
  _settle() {
    this._clearTimer();
    this.wanted = false;
    if (this.interim) { this.finalText = `${this.finalText} ${this.interim}`.trim(); this.interim = ''; }
    this.complete = true;
    this.onText(this.finalText, '');
    this._setState('paused');
  }

  _fail(code) {
    this._clearTimer();
    this.wanted = false;
    this.complete = false;
    try { this.rec?.abort(); } catch { /* ignore */ }
    this._setState('error');
    this.onError(code);
  }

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
      if (ev.error === 'no-speech' || ev.error === 'aborted') return; // normal : on relance (ou on termine) dans onend
      this._fail(ev.error);
    };
    rec.onend = () => {
      if (rec !== this.rec) return; // ancienne session déjà remplacée
      // Chrome arrête la session après quelques secondes de silence : on la relance tant que l'utilisateur parle.
      if (this.wanted && this.state === 'listening' && this.restarts < 40) {
        this.restarts += 1;
        try { rec.start(); } catch { /* déjà démarrée */ }
        return;
      }
      if (this.state === 'finalizing' || this.state === 'listening') this._settle(); // VRAIE fin de reconnaissance
    };
    return rec;
  }

  start() {
    if (!SR) { this.onError('unsupported'); return; }
    this._clearTimer();
    this.wanted = true;
    this.complete = false;
    this.restarts = 0;
    this.interim = '';
    this.rec = this._build();
    try {
      this.rec.start();
      this._setState('listening');
    } catch (e) {
      this.wanted = false;
      this.onError('start_failed');
    }
  }

  /** L'utilisateur arrête de parler : le micro est coupé mais on ATTEND l'événement de fin avant de dire « terminé ». */
  pause() {
    if (this.state !== 'listening') return;
    this.wanted = false;
    this.complete = false;
    this._setState('finalizing');
    this._timer = setTimeout(() => this._fail('incomplete'), this.finalizeTimeoutMs);
    try { this.rec?.stop(); } catch { this._fail('incomplete'); }
  }

  resume() { this.start(); }

  /** Texte définitif complet, ou `null` tant que la reconnaissance n'a pas réellement terminé. */
  result() { return this.ready ? this.finalText.trim() : null; }

  /** Compatibilité : ne renvoie jamais un résultat partiel. */
  finish() { return this.result(); }

  cancel() {
    this._clearTimer();
    this.wanted = false;
    this.complete = false;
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
