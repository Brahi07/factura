import test from 'node:test';
import assert from 'node:assert/strict';

const mem = {};
globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };

const prefs = await import('../public/js/voice/prefs.js');
const { prepareForSpeech, splitLong, toSegments } = await import('../public/js/voice/tts-text.js');

test('vitesses : les 6 paliers demandés', () => {
  assert.deepEqual(prefs.SPEEDS.map((s) => s.value), [0.75, 0.9, 1, 1.1, 1.25, 1.5]);
});
test('vitesse par défaut = normale, puis enregistrée et conservée', () => {
  assert.equal(prefs.getSpeed(), 1);
  prefs.setSpeed(1.25);
  assert.equal(prefs.getSpeed(), 1.25);
  assert.equal(prefs.getVoicePref().rate, 1.25);
  prefs.setVoicePref({ name: 'piper', rate: 0.75 });
  assert.deepEqual(prefs.getVoicePref(), { name: 'piper', rate: 0.75 });
});
test('anciennes valeurs (0.8 / 0.92 / 1.05) ramenées au palier le plus proche', () => {
  assert.equal(prefs.nearestSpeed(0.8), 0.75);
  assert.equal(prefs.nearestSpeed(0.92), 0.9);
  assert.ok([1, 1.1].includes(prefs.nearestSpeed(1.05)));
  assert.equal(prefs.nearestSpeed('abc'), 1);
  assert.equal(prefs.nearestSpeed(9), 1.5);
});
test('vitesse suivante : cycle complet', () => {
  let v = 0.75; const seen = [];
  for (let i = 0; i < 6; i += 1) { v = prefs.nextSpeed(v); seen.push(v); }
  assert.deepEqual(seen, [0.9, 1, 1.1, 1.25, 1.5, 0.75]);
});
test('changement de vitesse notifié en direct', () => {
  let got = null; const off = prefs.onVoicePrefChange((p) => { got = p.rate; });
  prefs.setSpeed(1.1); assert.equal(got, 1.1); off(); prefs.setSpeed(1); assert.equal(got, 1.1);
});

test('préparation du texte', () => {
  assert.equal(prepareForSpeech('Total : 5 000 F CFA — merci 😀'), 'Total : 5 000 francs CFA, merci.');
  assert.equal(prepareForSpeech('   '), '');
});
test('phrases longues coupées naturellement', () => {
  const long = 'Vous avez vendu deux sacs de riz, trois bidons d’huile, cinq paquets de sucre et dix boîtes de lait à Madame Ouédraogo pour un total de cent dix mille francs.';
  const parts = splitLong(long, 80);
  assert.ok(parts.length >= 2);
  assert.ok(parts.every((p) => p.length <= 90), JSON.stringify(parts));
  assert.equal(parts.join(' ').replace(/[,.]/g, '').replace(/\s+/g, ' '), long.replace(/[,.]/g, '').replace(/\s+/g, ' '));
});
test('segments : jamais vides, plafonnés', () => {
  assert.deepEqual(toSegments(['', '  ', 'Bonjour']), ['Bonjour.']);
  assert.equal(toSegments(Array(200).fill('Un produit.')).length, 60);
});

// ---- Client Piper : cache, panne, disjoncteur (réseau simulé) ----
globalThis.caches = (() => { const stores = new Map(); return {
  open: async (n) => { if (!stores.has(n)) stores.set(n, new Map()); const m = stores.get(n);
    return { match: async (r) => m.get(r.url), put: async (r, res) => { m.set(r.url, res); }, keys: async () => [...m.keys()].map((u) => ({ url: u })), delete: async (k) => m.delete(k.url) }; },
  delete: async (n) => stores.delete(n) }; })();
globalThis.Request = class { constructor(u) { this.url = u; } };
const wav = () => new Blob([new Uint8Array(500)], { type: 'audio/wav' });
const piper = await import('../public/js/voice/piper.js');
piper.settings.url = 'https://piper.test'; piper.settings.stallMs = 80; piper.settings.retryMs = 10; // le service est désactivé dans config.js (en pause) : on l'active pour tester le client

test('Piper : même texte = un seul appel réseau (cache)', async () => {
  piper.resetForTests(); let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: true, blob: async () => wav() }; };
  assert.ok(await piper.get('Bonjour.'));
  assert.ok(await piper.get('Bonjour.'));
  assert.equal(calls, 1);
});
test('Piper : panne -> null (repli voix appareil) puis disjoncteur ouvert', async () => {
  piper.resetForTests(); let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('réseau'); };
  for (let i = 0; i < 3; i += 1) assert.equal(await piper.get(`Texte ${i}.`), null);
  assert.equal(piper.isAvailable(), false);
  const before = calls; assert.equal(await piper.get('Autre.'), null); assert.equal(calls, before);
});
test('Piper : service trop lent -> null sans bloquer', async () => {
  piper.resetForTests();
  globalThis.fetch = () => new Promise((r) => setTimeout(() => r({ ok: true, blob: async () => wav() }), 300));
  const t = Date.now(); assert.equal(await piper.get('Lent.', { waitMs: 30 }), null); assert.ok(Date.now() - t < 200);
  assert.ok(await piper.get('Lent.', { waitMs: 2000 })); // la synthèse a continué en arrière-plan
});
test('Piper : réponse invalide refusée', async () => {
  piper.resetForTests();
  globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob([new Uint8Array(10)]) });
  assert.equal(await piper.get('Vide.'), null);
});
test('Piper : requête sans identifiant de compte', async () => {
  piper.resetForTests(); let init;
  globalThis.fetch = async (u, i) => { init = i; return { ok: true, blob: async () => wav() }; };
  await piper.get('Confidentialité.');
  assert.equal(init.credentials, 'omit'); assert.equal(init.referrerPolicy, 'no-referrer');
  assert.deepEqual(Object.keys(JSON.parse(init.body)).sort(), ['text', 'voice']);
});
test('déconnexion : cache audio effacé', async () => {
  piper.resetForTests(); let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: true, blob: async () => wav() }; };
  await piper.get('Secret.'); await piper.clearAudioCache(); await piper.get('Secret.');
  assert.equal(calls, 2);
});

test('ECHO PIPER en pause (config.js) : aucune requête réseau, voix de l’appareil uniquement', async () => {
  const saved = piper.settings.url; piper.settings.url = ''; piper.resetForTests();
  let calls = 0; globalThis.fetch = async () => { calls += 1; return { ok: true, blob: async () => wav() }; };
  assert.equal(piper.isAvailable(), false);
  assert.equal(await piper.get('Bonjour.'), null); piper.warmUp();
  assert.equal(calls, 0); piper.settings.url = saved;
});
