import test from 'node:test';
import assert from 'node:assert/strict';
import { createBusyTracker } from '../public/js/core/busy.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('voyant « connexion lente » : invisible si la requête est rapide', async () => {
  const b = createBusyTracker(60); const seen = [];
  b.subscribe((v) => seen.push(v));
  b.begin(); await sleep(20); b.end(); await sleep(80);
  assert.deepEqual(seen, []); assert.equal(b.visible, false);
});
test('voyant : apparaît après le délai, disparaît quand tout est fini', async () => {
  const b = createBusyTracker(40); const seen = [];
  b.subscribe((v) => seen.push(v));
  b.begin(); b.begin(); await sleep(80);
  assert.equal(b.visible, true); b.end(); assert.equal(b.visible, true); b.end();
  assert.equal(b.visible, false); assert.deepEqual(seen, [true, false]); assert.equal(b.pending, 0);
});
test('voyant : end() en trop ne rend pas le compteur négatif', () => {
  const b = createBusyTracker(10); b.end(); b.end(); assert.equal(b.pending, 0);
});

// ---- Couche HTTP : dédoublonnage des lectures identiques ----
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = { addEventListener() {}, removeEventListener() {}, location: { hash: '', href: 'http://x/', pathname: '/' }, localStorage: globalThis.localStorage, history: { replaceState() {} } };
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };
globalThis.navigator ??= { onLine: true };
let calls = 0; let delay = 30;
globalThis.fetch = async (url) => { calls += 1; await sleep(delay); return { ok: true, status: 200, text: async () => JSON.stringify([{ n: 1 }, { n: 2 }]) }; };
const http = await import('../public/js/services/http.js').catch((e) => ({ error: e }));

test('HTTP : deux lectures identiques simultanées = UNE requête réseau, copies indépendantes', async (t) => {
  if (http.error) return t.skip(`module http non chargeable hors navigateur : ${http.error.message}`);
  calls = 0;
  const [a, b] = await Promise.all([http.rest('invoices?limit=3'), http.rest('invoices?limit=3')]);
  assert.equal(calls, 1);
  a.reverse(); // un écran qui modifie sa liste ne doit pas toucher celle de l'autre
  assert.deepEqual(b.map((x) => x.n), [1, 2]);
});
test('HTTP : les écritures ne sont jamais partagées', async (t) => {
  if (http.error) return t.skip('module http non chargeable');
  calls = 0;
  await Promise.all([http.rest('invoices', { method: 'POST', body: { a: 1 } }), http.rest('invoices', { method: 'POST', body: { a: 1 } })]);
  assert.equal(calls, 2);
});
