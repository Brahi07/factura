import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDictation } from '../public/js/voice/parse-dictation.js';
import { interpretCommand } from '../public/js/voice/commands.js';
import frLang from '../public/js/voice/lang/fr.js';
import { draftFromParse, draftTotals, applyCommand } from '../public/js/voice/draft-ops.js';
import { mergeProduct, learningFromInvoice } from '../public/js/voice/product-memory.js';
import { findProduct } from '../public/js/voice/product-match.js';

const DICT = 'Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs.';
const draftOf = (t, products) => draftFromParse(parseDictation(t, { products }));
const run = (d, said) => { const c = interpretCommand(said, d, {}); return { c, ...applyCommand(d, c) }; };

test('1 produit : phrase de la capture', () => {
  const d = draftOf('Ibrahim 20 sac de ciment 5500 francs');
  assert.equal(d.client, 'Ibrahim');
  assert.equal(d.items.length, 1);
  assert.equal(d.items[0].qty, 20);
  assert.equal(d.items[0].unit_price, 5500);
  assert.equal(draftTotals(d).total, 110000);
  const s = frLang.confirm.confirmScript(d);
  assert.equal(s.ask.show, "C’est bon ?");
  assert.match(s.lines.map((l) => l.show).join(' '), /Total/);
});

test('3 produits : un seul « C\'est bon ? » à la fin', () => {
  const d = draftOf('Ibrahim, 20 sacs de ciment à 5500 francs, 10 tôles à 4000 francs, 5 sacs de riz à 25000 francs');
  assert.equal(d.items.length, 3);
  assert.equal(draftTotals(d).total, 110000 + 40000 + 125000);
  const s = frLang.confirm.confirmScript(d);
  const all = [...s.lines.map((l) => l.say), s.ask.say].join(' ');
  assert.equal((all.match(/C.est bon/g) || []).length, 1);
  assert.equal(s.lines.filter((l) => /fait/.test(l.say)).length, 3);
});

test('nom mal reconnu corrigé par la mémoire', () => {
  const mem = [{ id: 'p1', name: 'sacs de ciment', unit: 'sacs', aliases: [], prices: [5500], uses: 3 }];
  const d = draftOf('Ibrahim 20 sac de siment', mem);
  assert.equal(d.items[0].name, 'sacs de ciment');
  assert.equal(d.items[0].unit_price, null);
  assert.deepEqual(d.items[0].suggested_prices, [5500]);
});

test('correction vocale du prix', () => {
  const d = draftOf(DICT);
  const r = run(d, 'Le prix du ciment est 6000');
  assert.equal(r.c.type, 'set_price');
  assert.equal(r.draft.items[0].unit_price, 6000);
  assert.equal(draftTotals(r.draft).total, 120000 + 40000);
});

test('ajout vocal après première reconnaissance', () => {
  const r = run(draftOf(DICT), 'Ajoute 5 sacs de riz à 25000 francs');
  assert.equal(r.draft.items.length, 3);
  assert.equal(draftTotals(r.draft).total, 150000 + 125000);
});

test('suppression vocale', () => {
  const r = run(draftOf(DICT), 'Supprime les tôles');
  assert.equal(r.draft.items.length, 1);
  assert.equal(draftTotals(r.draft).total, 110000);
});

test('totaux, remise, avance, reste', () => {
  const d = draftOf(DICT);
  d.discount = 10000; d.advance = 50000;
  const t = draftTotals(d);
  assert.equal(t.subtotal ?? t.total + 10000, 150000);
  assert.equal(t.total, 140000);
  assert.equal(t.balance ?? t.remaining, 90000);
});

test('confirmation et ambiguïté', () => {
  const d = draftOf(DICT);
  assert.equal(interpretCommand("C'est bon", d, {}).type, 'confirm');
  assert.equal(interpretCommand('6000', d, {}).type, 'ambiguous');
});

test('mémoire : alias appris et fusion des prix', () => {
  let list = [];
  list = mergeProduct(list, { name: 'fer de 12', unit: 'barres', price: 5000 }, 1);
  list = mergeProduct(list, { name: 'fer de 12', unit: 'barres', price: 5200 }, 2);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].prices, [5200, 5000]);
  assert.equal(list[0].uses, 2);
  const l = learningFromInvoice([{ name: 'sacs de ciment', heard: 'sacs de siment', qty: 1, unit_price: 5500 }]);
  assert.ok(JSON.stringify(l).includes('siment'));
  const mem = [{ id: 'a', name: 'sacs de ciment', aliases: ['sacs de siment'], prices: [], unit: 'sacs' }];
  assert.equal(findProduct('sacs de siment', mem)?.via, 'alias');
  assert.equal(findProduct('fer de 10', [{ name: 'fer de 12', aliases: [], prices: [] }]), null);
});

import { VoiceAssistant } from '../public/js/voice/assistant.js';

test('assistant : présentation, correction, ajout, suppression puis confirmation', async () => {
  let draft = draftOf(DICT);
  const spoken = []; const answers = ['Le prix du ciment est 6000', 'Ajoute 5 sacs de riz à 25000 francs', 'Supprime les tôles', "C'est bon"];
  const a = new VoiceAssistant({
    getDraft: () => draft, onChange: (d) => { draft = d; },
    say: async (t) => { spoken.push(t); }, listen: async () => ({ text: answers.shift() }),
  });
  assert.equal(await a.run(), 'confirmed');
  assert.equal(draft.items.length, 2);
  assert.equal(draftTotals(draft).total, 120000 + 125000);
  // la première présentation contient tous les produits puis UNE question
  const first = spoken.slice(0, 7).join(' | ');
  assert.match(first, /Ibrahim/); assert.match(first, /quarante mille/);
  assert.equal(spoken.filter((s, i) => i < 7 && /C.est bon/.test(s)).length, 1);
  assert.match(spoken.join(' '), /six mille/); // « Prix de … : six mille francs »
});

test('assistant : information manquante demandée avant « C\'est bon ? »', async () => {
  let draft = draftOf('Ibrahim 20 sacs de ciment');
  const spoken = []; const answers = ['5500', 'oui'];
  const a = new VoiceAssistant({ getDraft: () => draft, onChange: (d) => { draft = d; }, say: async (t) => spoken.push(t), listen: async () => ({ text: answers.shift() }) });
  assert.equal(await a.run(), 'confirmed');
  assert.equal(draft.items[0].unit_price, 5500);
  assert.match(spoken[spoken.length - 1] || '', /C.est bon/);
});

test('commandes de correction : nom du client, quantité avec unité, autre produit', () => {
  const d = draftOf('Ibrahim, 20 sacs de ciment à 5500 francs, 10 cartons de savon à 2000 francs, 10 tôles à 4000 francs');
  let r = run(d, "Change le nom du client, c'est Moussa.");
  assert.equal(r.c.type, 'set_client'); assert.equal(r.draft.client, 'Moussa');
  r = run(d, 'La quantité de savon est 20 cartons, pas 10.');
  assert.equal(r.c.type, 'set_qty'); assert.equal(r.draft.items[1].qty, 20);
  assert.equal(draftTotals(r.draft).total, 110000 + 40000 + 40000);
  r = run(d, 'Ajoute un autre produit.');
  assert.equal(r.c.type, 'add_blank'); assert.equal(r.draft.items.length, 4); assert.equal(r.draft.items[3].editing, true);
});

test('correction guidée : question « Quel produit ? » avant de modifier, puis « Autre chose ? »', async () => {
  let draft = draftOf('Ibrahim, 20 sacs de ciment à 5500 francs, 10 tôles à 4000 francs');
  const spoken = []; const answers = ['6000', 'les tôles', 'non'];
  const a = new VoiceAssistant({ getDraft: () => draft, onChange: (d) => { draft = d; }, say: async (t) => spoken.push(t), listen: async () => ({ text: answers.shift() }) });
  assert.equal(await a.correct(), 'done');
  assert.ok(spoken.some((t) => /Quel produit/.test(t)), 'question posée avant de modifier');
  assert.equal(draft.items[0].unit_price, 5500, 'le ciment n’a pas été modifié');
  assert.equal(draft.items[1].unit_price, 6000, 'seules les tôles ont changé');
  assert.ok(spoken.some((t) => /Autre chose à corriger/.test(t)));
  assert.equal(draft.items.length, 2, 'la facture n’est pas refaite');
});
