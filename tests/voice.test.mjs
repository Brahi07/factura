import test from 'node:test';
import assert from 'node:assert/strict';
import { toWordsFr, amountToSpeechFr, quantityToSpeechFr, wordsToNumber } from '../public/js/voice/numbers-fr.js';
import { parseDictation, numberWordsToDigits, normalizeDigits } from '../public/js/voice/parse-dictation.js';
import fr from '../public/js/voice/lang/fr.js';

test('nombres -> lettres', () => {
  const cases = {
    0: 'zéro', 1: 'un', 16: 'seize', 17: 'dix-sept', 21: 'vingt et un', 22: 'vingt-deux', 31: 'trente et un',
    70: 'soixante-dix', 71: 'soixante et onze', 77: 'soixante-dix-sept', 80: 'quatre-vingts', 81: 'quatre-vingt-un',
    90: 'quatre-vingt-dix', 99: 'quatre-vingt-dix-neuf', 100: 'cent', 101: 'cent un', 200: 'deux cents',
    201: 'deux cent un', 280: 'deux cent quatre-vingts', 1000: 'mille', 1001: 'mille un', 2000: 'deux mille',
    5500: 'cinq mille cinq cents', 15000: 'quinze mille', 24000: 'vingt-quatre mille', 80000: 'quatre-vingt mille',
    110000: 'cent dix mille', 200000: 'deux cent mille', 229000: 'deux cent vingt-neuf mille',
    875000: 'huit cent soixante-quinze mille', 1000000: 'un million', 2000000: 'deux millions',
    2500000: 'deux millions cinq cent mille', 1000000000: 'un milliard', 79000: 'soixante-dix-neuf mille',
  };
  for (const [n, w] of Object.entries(cases)) assert.equal(toWordsFr(Number(n)), w, `n=${n}`);
});

test('montants et quantités', () => {
  assert.equal(amountToSpeechFr(1), 'un franc');
  assert.equal(amountToSpeechFr(0), 'zéro franc');
  assert.equal(amountToSpeechFr(30000), 'trente mille francs');
  assert.equal(quantityToSpeechFr(2), 'deux');
  assert.equal(quantityToSpeechFr(2.5), 'deux virgule cinq');
});

test('mots -> nombre', () => {
  const cases = [
    [['vingt'], 20], [['quatre-vingt-dix'], 90], [['quatre', 'vingts'], 80], [['soixante', 'et', 'onze'], 71],
    [['cinq', 'mille', 'cinq', 'cents'], 5500], [['cent', 'mille'], 100000], [['deux', 'cents'], 200],
    [['trois', 'cent', 'quatre', 'vingt'], 380], [['mille'], 1000], [['un', 'million'], 1000000],
    [['vingt-cinq', 'mille'], 25000], [['deux', 'mille', 'vingt-six'], 2026],
  ];
  for (const [w, n] of cases) assert.equal(wordsToNumber(w), n, w.join(' '));
  // aller-retour de 1 à 9999
  for (let n = 1; n < 10000; n += 7) assert.equal(wordsToNumber(toWordsFr(n).split(' ')), n, `aller-retour ${n}`);
  for (const n of [80, 180, 280, 1080, 80000, 99999, 123456, 1234567]) {
    assert.equal(wordsToNumber(toWordsFr(n).split(' ')), n, `aller-retour ${n}`);
  }
});

test('normalisation des chiffres', () => {
  assert.equal(normalizeDigits('5 500 francs'), '5500 francs');
  assert.equal(normalizeDigits('1 250 000'), '1250000');
  assert.equal(normalizeDigits('5 mille 500'), '5500');
  assert.equal(normalizeDigits('2 millions'), '2000000');
  assert.equal(normalizeDigits('2,5 kilos'), '2,5 kilos');
  assert.equal(numberWordsToDigits('une facture pour un client'), 'une facture pour un client');
  assert.equal(numberWordsToDigits('vingt sacs à cinq mille cinq cents francs'), '20 sacs à 5500 francs');
});

test('dictée : exemple de la page de création', () => {
  const r = parseDictation('Fais une facture pour Ibrahim. Il a acheté 20 sacs de ciment à 5500 francs.');
  assert.equal(r.client, 'Ibrahim');
  assert.deepEqual(r.items, [{ name: 'sacs de ciment', qty: 20, unit: 'sacs', unit_price: 5500, heard: 'sacs de ciment' }]);
  assert.deepEqual(r.warnings, []);
});

test('dictée : plusieurs lignes en toutes lettres (facture FAC-0008)', () => {
  const r = parseDictation('Facture pour Musa : vingt sacs de ciment à cinq mille cinq cents francs, cent pots de peinture à quatre mille cinq cents francs, deux cents paquets de clous à mille cinq cents francs et cent mètres de fil électrique à cent cinquante francs');
  assert.equal(r.client, 'Musa');
  assert.deepEqual(r.items.map((i) => [i.name, i.qty, i.unit_price]), [
    ['sacs de ciment', 20, 5500], ['pots de peinture', 100, 4500],
    ['paquets de clous', 200, 1500], ['fil électrique', 100, 150]]);
  assert.equal(r.items[3].unit, 'mètres'); // mesure : unité à part, le nom reste le produit
  const total = r.items.reduce((s, i) => s + i.qty * i.unit_price, 0);
  assert.equal(total, 875000);
});

test('dictée : article, quantité implicite, remise et avance', () => {
  const r = parseDictation('Facture pour awa sore, il a pris du riz à 15 000 francs et 3 bidons d\'huile à 8 000 francs avec une remise de 2 000 et une avance de 10 000');
  assert.equal(r.client, 'Awa Sore');
  assert.deepEqual(r.items.map((i) => [i.name, i.qty, i.unit_price]), [['riz', null, 15000], ['bidons d\'huile', 3, 8000]]);
  assert.deepEqual(r.issues, [{ code: 'qty', index: 0 }]); // « du riz » : quantité non dite, jamais inventée
  assert.equal(r.discount, 2000);
  assert.equal(r.advance, 10000);
});

test('dictée : sans « facture pour » et quantités décimales', () => {
  const a = parseDictation('Ibrahim a acheté deux sacs de riz à quinze mille francs');
  assert.equal(a.client, 'Ibrahim');
  assert.deepEqual(a.items.map((i) => [i.name, i.qty, i.unit_price]), [['sacs de riz', 2, 15000]]);
  const b = parseDictation('Facture pour Issa, 2,5 kilos de sucre à 800 francs');
  assert.equal(b.items[0].qty, 2.5);
  assert.equal(b.items[0].name, 'sucre');
  assert.equal(b.items[0].unit, 'kilos');
  const c = parseDictation('facture pour Issa un sac de sucre à vingt-cinq mille');
  assert.deepEqual(c.items.map((i) => [i.name, i.qty, i.unit_price]), [['sac de sucre', 1, 25000]]);
});

test('dictée : corrections apprises et cas dégradés', () => {
  const r = parseDictation('facture pour Ibrahim, malia à 7500', { corrections: { malia: 'Maria' } });
  assert.equal(r.items[0].name, 'Maria');
  const empty = parseDictation('   ');
  assert.deepEqual(empty.warnings, ['empty']);
  const none = parseDictation('bonjour tout le monde');
  assert.ok(none.warnings.includes('no_items'));
  assert.ok(none.warnings.includes('no_client'));
});

test('lecture vocale : client puis un produit par phrase, sans numéro ni date ni introduction', () => {
  const inv = {
    seller_name: 'Boutique Awa', number: 7, issued_on: '2026-11-12', client_name: 'Ibrahim',
    items: [
      { name: 'clous', qty: 20, unit: 'paquet', unit_price: 2000, amount: 40000 },
      { name: 'tôles', qty: 5, unit: null, unit_price: 3500, amount: 17500 },
      { name: 'peinture', qty: 2, unit: 'pots', unit_price: 8000, amount: 16000 },
    ],
    subtotal: 73500, discount: 5000, advance: 10000, total: 68500, balance: 58500,
  };
  assert.deepEqual(fr.invoiceScript(inv), [
    'Client : Ibrahim.',
    'vingt paquets de clous à deux mille francs l’unité, total quarante mille francs.',
    'cinq tôles à trois mille cinq cents francs l’unité, total dix-sept mille cinq cents francs.',
    'deux pots de peinture à huit mille francs l’unité, total seize mille francs.',
  ]);
});

test('lecture vocale : informations absentes non inventées', () => {
  const s = fr.invoiceScript({ number: 0, items: [{ name: 'Riz', qty: 1, unit_price: 100, amount: 100 }], total: 100 }, { perspective: 'own' });
  assert.equal(s.length, 1);
  assert.ok(!s.some((l) => /Client|Bonjour|De la part|Facture numéro|avance|montant total/i.test(l)));
  assert.equal(fr.invoiceScript({ client_name: 'Awa', items: [] }).join('|'), 'Client : Awa.');
  assert.deepEqual(fr.invoiceScript({ items: [{ name: 'sel', qty: 2 }] }), ['deux sels.']); // pas de prix inventé
});
