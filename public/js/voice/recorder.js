// Enregistrement d'un message vocal (MediaRecorder). Durée maximale : 120 s.

export const MAX_VOICE_SECONDS = 120;

export const recordingSupported = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

function pickMime() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
}

export class VoiceRecorder {
  constructor({ onTick } = {}) {
    this.onTick = onTick || (() => {});
    this.chunks = [];
    this.startedAt = 0;
    this.timer = null;
    this.stream = null;
    this.rec = null;
    this.done = null;
  }

  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mimeType = pickMime();
    this.rec = new MediaRecorder(this.stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.startedAt = Date.now();
    this.done = new Promise((resolve) => {
      this.rec.onstop = () => {
        const seconds = Math.max(1, Math.round((Date.now() - this.startedAt) / 1000));
        const type = (this.rec.mimeType || mimeType || 'audio/webm').split(';')[0];
        resolve({ blob: new Blob(this.chunks, { type }), seconds, type });
      };
    });
    this.rec.start(250);
    this.timer = setInterval(() => {
      const s = Math.round((Date.now() - this.startedAt) / 1000);
      this.onTick(s);
      if (s >= MAX_VOICE_SECONDS) this.stop();
    }, 250);
  }

  _release() {
    clearInterval(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
  }

  /** @returns {Promise<{blob: Blob, seconds: number, type: string}>} */
  async stop() {
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    const result = await this.done;
    this._release();
    return result;
  }

  cancel() {
    if (this.rec && this.rec.state !== 'inactive') {
      this.rec.onstop = null;
      this.rec.stop();
    }
    this._release();
  }
}
