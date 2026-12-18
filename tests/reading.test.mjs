import test from 'node:test';
import assert from 'node:assert/strict';

// ---------- 1) Lecture d'une facture : contenu exact ----------
const { default: fr } = await import('../public/js/voice/lang/fr.js');

test('1 produit : client + une phrase', () => {
  assert.deepEqual(fr.invoiceScript({ client_name: 'Ibrahim', items: [{ name: 'clous', qty: 20, unit: 'paquet', unit_price: 2000, amount: 40000 }] }),
    ['Client : Ibrahim.', 'vingt paquets de clous à deux mille francs l’unité, total quarante mille francs.']);
});
test('plusieurs unités : singulier / pluriel / féminin accordés à la quantité', () => {
  const s = fr.invoiceScript({ client_name: 'Awa', items: [
    { name: 'riz', qty: 1, unit: 'sacs', unit_price: 15000, amount: 15000 },
    { name: 'tôle', qty: 1, unit: null, unit_price: 3500, amount: 3500 },
    { name: 'tôle', qty: 5, unit: null, unit_price: 3500, amount: 17500 },
    { name: 'huile', qty: 21, unit: 'bidon', unit_price: 1000, amount: 21000 },
    { name: 'ciment', qty: 80, unit: 'sac', unit_price: 100, amount: 8000 },
  ] });
  assert.equal(s[1], 'un sac de riz à quinze mille francs l’unité, total quinze mille francs.');
  assert.ok(s[2].startsWith('une tôle à '), s[2]);
  assert.ok(s[3].startsWith('cinq tôles à '), s[3]);
  assert.ok(s[4].startsWith('vingt et un bidons d’huile à '), s[4]);
  assert.ok(s[5].startsWith('quatre-vingts sacs de ciment à '), s[5]);
});
test('longue liste : une phrase par produit, dans l’ordre, montants exacts, rien d’administratif', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ name: 'clous', qty: i + 1, unit: 'paquet', unit_price: 100 * (i + 1), amount: (i + 1) * 100 * (i + 1) }));
  const s = fr.invoiceScript({ number: 12, issued_on: '2026-12-01', seller_name: 'Boutique', client_name: 'Moussa', total: 999999, items });
  assert.equal(s.length, 41);
  assert.equal(s[0], 'Client : Moussa.');
  assert.ok(!s.join(' ').match(/numéro|date|Boutique|Bonjour|montant total|réduction|avance|reste/i));
  assert.equal(s[10], 'dix paquets de clous à mille francs l’unité, total dix mille francs.');
  assert.equal(s[40], 'quarante paquets de clous à quatre mille francs l’unité, total seize mille francs.'.replace('seize mille', 'cent soixante mille'));
});
test('exactitude : le total vient de la facture (pas recalculé) ; rien d’inventé si absent', () => {
  assert.match(fr.invoiceScript({ client_name: 'X', items: [{ name: 'sel', qty: 2, unit_price: 500, amount: 900 }] })[1], /total neuf cents francs/);
  assert.deepEqual(fr.invoiceScript({ items: [{ name: 'sel', qty: 2 }] }), ['deux sels.']);
  assert.deepEqual(fr.invoiceScript({ client_name: 'X', items: [] }), ['Client : X.']);
});

// ---------- 2) Reconnaissance vocale : fin RÉELLE avant de pouvoir créer ----------
class FakeRec {
  static all = [];
  constructor() { FakeRec.all.push(this); this.started = 0; }
  start() { this.started += 1; }
  stop() { this.stopped = true; }
  abort() { this.aborted = true; }
  say(text, isFinal = true) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] }); }
}
globalThis.window = { SpeechRecognition: FakeRec };
const { DictationSession } = await import('../public/js/voice/recognizer.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const make = (o = {}) => { FakeRec.all.length = 0; const errs = []; const s = new DictationSession({ onError: (c) => errs.push(c), ...o }); s.start(); return { s, rec: FakeRec.all[0], errs }; };

test('dictée : pendant que l’on parle → pas prêt', () => {
  const { s, rec } = make(); rec.say('trois sacs', false);
  assert.equal(s.state, 'listening'); assert.equal(s.ready, false); assert.equal(s.result(), null);
});
test('dictée : micro coupé mais traitement en cours → toujours pas prêt, aucun délai fixe', async () => {
  const { s } = make(); s.pause();
  assert.equal(s.state, 'finalizing'); assert.equal(s.ready, false);
  await sleep(120); // un délai ne suffit pas : seul l’événement de fin compte
  assert.equal(s.ready, false); assert.equal(s.result(), null);
});
test('dictée : les derniers résultats arrivent APRÈS stop() → inclus ; prêt seulement après l’événement de fin', () => {
  const { s, rec } = make(); rec.say('trois sacs de riz');
  s.pause(); assert.equal(s.ready, false);
  rec.say('et deux bidons'); assert.equal(s.ready, false); // résultat reçu mais pas encore la fin
  rec.onend();
  assert.equal(s.state, 'paused'); assert.equal(s.ready, true);
  assert.equal(s.result(), 'trois sacs de riz et deux bidons');
});
test('dictée : erreur pendant la finalisation → jamais prêt, résultat nul', () => {
  const { s, rec, errs } = make(); rec.say('trois sacs'); s.pause();
  rec.onerror({ error: 'network' }); rec.onend?.();
  assert.equal(s.state, 'error'); assert.equal(s.ready, false); assert.equal(s.result(), null); assert.deepEqual(errs, ['network']);
});
test('dictée : l’événement de fin n’arrive jamais → erreur « incomplete », pas de résultat partiel', async () => {
  const { s, rec, errs } = make({ finalizeTimeoutMs: 60 }); rec.say('trois sacs'); s.pause();
  await sleep(120);
  assert.equal(s.state, 'error'); assert.equal(s.ready, false); assert.deepEqual(errs, ['incomplete']); assert.equal(s.result(), null);
});
test('dictée : silence → le navigateur coupe, on relance tant que l’utilisateur n’a pas arrêté', () => {
  const { s, rec } = make(); rec.say('un'); rec.onend();
  assert.equal(s.state, 'listening'); assert.equal(rec.started, 2); assert.equal(s.ready, false);
});
test('dictée : reprendre après un arrêt conserve le texte déjà dit', () => {
  const { s, rec } = make(); rec.say('trois sacs'); s.pause(); rec.onend();
  assert.equal(s.ready, true); s.resume(); assert.equal(s.ready, false); assert.equal(s.state, 'listening');
  const rec2 = FakeRec.all.at(-1); rec2.say('et du sel'); s.pause(); rec2.onend();
  assert.equal(s.result(), 'trois sacs et du sel');
});
