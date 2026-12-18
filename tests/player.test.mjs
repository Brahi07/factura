// Lecteur audio : préchargement, attente en cas de connexion lente, reprise exacte, cache par utilisateur (réseau et audio simulés).
import test from 'node:test';
import assert from 'node:assert/strict';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const spoken = []; // lectures par la voix de l'APPAREIL (ne doivent pas arriver tant que le réseau finit par répondre)
const synth = { getVoices: () => [], cancel() {}, addEventListener() {}, speak(u) { spoken.push(u.text); setTimeout(() => u.onend?.(), 5); } };
globalThis.window = { speechSynthesis: synth };
globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
let currentReader = null; const events = []; const playedAt = [];
globalThis.Audio = class {
  constructor() { this.volume = 1; }
  play() { if (this.volume !== 0) { events.push('play'); playedAt.push(currentReader?.index); setTimeout(() => this.onended?.(), 8); } return Promise.resolve(); }
  pause() {}
};
globalThis.Request = class { constructor(u) { this.url = u; } };
globalThis.caches = (() => { const m = new Map(); return { open: async () => ({ match: async (r) => m.get(r.url), put: async (r, res) => { m.set(r.url, res); }, keys: async () => [...m.keys()].map((u) => ({ url: u })), delete: async (k) => m.delete(k.url) }), delete: async () => { m.clear(); return true; } }; })();

let requests = []; let delays = {}; let failures = {};
globalThis.fetch = async (url, init) => {
  const text = JSON.parse(init.body).text; requests.push(text);
  if (failures[text] > 0) { failures[text] -= 1; throw new TypeError('Failed to fetch'); }
  await sleep(delays[text] || 5); events.push(`done:${text}`);
  return { ok: true, blob: async () => new Blob([new Uint8Array(600)], { type: 'audio/wav' }) };
};

const piper = await import('../public/js/voice/piper.js');
piper.settings.url = 'https://piper.test'; piper.settings.stallMs = 3000; piper.settings.retryMs = 10;
const { SpeechReader } = await import('../public/js/voice/speak.js');
const SENT = ['Un.', 'Deux.', 'Trois.', 'Quatre.', 'Cinq.', 'Six.'];

function run(onTick) {
  return new Promise((resolve) => {
    const trace = [];
    const r = new SpeechReader(SENT, { onChange: (st) => { trace.push({ ...st }); onTick?.(r, st); if (st.state === 'ended' || st.state === 'error') resolve({ r, trace }); } });
    currentReader = r; r.play();
  });
}
const reset = () => { requests = []; delays = {}; failures = {}; events.length = 0; playedAt.length = 0; spoken.length = 0; piper.resetForTests(); piper.settings.url = 'https://piper.test'; };

test('préchargement : la voix ne démarre qu’après les 2 premiers segments ; chaque segment est lu une fois, dans l’ordre', async () => {
  reset(); piper.setCacheOwner('u1');
  const { trace } = await run();
  const firstPlay = events.indexOf('play');
  assert.ok(events.indexOf('done:Un.') < firstPlay && events.indexOf('done:Deux.') < firstPlay, JSON.stringify(events.slice(0, 5)));
  assert.deepEqual(playedAt, [0, 1, 2, 3, 4, 5]);
  assert.equal(spoken.length, 0);
  assert.equal(new Set(requests).size, requests.length, 'aucun segment demandé deux fois');
  assert.equal(trace.at(-1).state, 'ended');
});

test('connexion lente au milieu : le cercle reste (loading), la lecture reprend seule, sans répétition ni voix de secours', async () => {
  reset(); delays['Quatre.'] = 400; piper.setCacheOwner('u1b');
  const loadingAt = [];
  await run((r, st) => { if (st.loading) loadingAt.push(st.index); });
  assert.ok(loadingAt.includes(3), `attente visible pendant le segment 4 : ${loadingAt}`);
  assert.deepEqual(playedAt, [0, 1, 2, 3, 4, 5]);
  assert.equal(spoken.length, 0);
});

test('coupure de connexion pendant la lecture : nouvelles tentatives, puis reprise exactement au même segment', async () => {
  reset(); failures['Quatre.'] = 4; piper.setCacheOwner('u1c');
  await run();
  assert.deepEqual(playedAt, [0, 1, 2, 3, 4, 5]);
  assert.equal(spoken.length, 0);
  assert.ok(requests.filter((t) => t === 'Quatre.').length >= 5);
});

test('pause pendant l’attente puis reprise : on repart du segment en attente, pas du début', async () => {
  reset(); delays['Quatre.'] = 400; piper.setCacheOwner('u1d');
  let paused = false;
  const done = run((r, st) => { if (!paused && st.loading && st.index === 3) { paused = true; r.pause(); setTimeout(() => r.resume(), 600); } });
  const { r } = await done;
  assert.equal(paused, true);
  assert.deepEqual(playedAt, [0, 1, 2, 3, 4, 5]);
  assert.equal(r.state, 'ended');
});

test('service définitivement injoignable : repli sur la voix de l’appareil, la lecture continue', async () => {
  reset(); piper.settings.stallMs = 60; failures['Trois.'] = 999; piper.setCacheOwner('u1e');
  await run();
  piper.settings.stallMs = 3000;
  assert.ok(spoken.includes('Trois.'));
  assert.equal(playedAt.length + spoken.length, 6);
});

test('confidentialité : le cache audio est propre à chaque utilisateur', async () => {
  reset(); piper.setCacheOwner('alice');
  await piper.get('Secret.'); await piper.get('Secret.');
  assert.equal(requests.length, 1, 'même utilisateur : cache');
  piper.setCacheOwner('bob'); await sleep(20);
  await piper.get('Secret.');
  assert.equal(requests.length, 2, 'autre utilisateur : rien n’est réutilisé');
});
