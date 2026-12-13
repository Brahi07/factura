import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTotals, validateDraft, lineAmount } from '../public/js/core/invoice-math.js';
import { formatCfa, formatDate, normalizePhone, formatPhone, invoiceNumber, isEmail, formatQty } from '../public/js/core/format.js';

test('totaux : identiques au calcul du serveur (FAC-0008)', () => {
  const items = [
    { name: 'a', qty: 20, unit_price: 5500 }, { name: 'b', qty: 100, unit_price: 4500 },
    { name: 'c', qty: 200, unit_price: 1500 }, { name: 'd', qty: 100, unit_price: 150 }];
  const t = computeTotals(items, 5000, 70000);
  assert.equal(t.subtotal, 875000); assert.equal(t.total, 870000); assert.equal(t.balance, 800000);
  assert.equal(lineAmount(2.5, 800), 2000);
});

test('validation du brouillon', () => {
  const base = { client_name: 'X', items: [{ name: 'a', qty: 1, unit_price: 10 }], discount: 0, advance: 0 };
  assert.equal(validateDraft(base), null);
  assert.match(validateDraft({ ...base, client_name: ' ' }), /client/);
  assert.match(validateDraft({ ...base, items: [] }), /produit/);
  assert.match(validateDraft({ ...base, items: [{ name: 'a', qty: 0, unit_price: 10 }] }), /quantité/);
  assert.match(validateDraft({ ...base, items: [{ name: 'a', qty: 1, unit_price: 10.5 }] }), /entier/);
  assert.match(validateDraft({ ...base, discount: 11 }), /remise/i);
  assert.match(validateDraft({ ...base, advance: 11 }), /avance/i);
});

test('formats', () => {
  assert.equal(formatCfa(229000).replace(/[  ]/g, ' '), '229 000 F CFA');
  assert.equal(formatDate('2026-11-12'), '12 novembre 2026');
  assert.equal(invoiceNumber(7), 'FAC-0007');
  assert.equal(formatQty(2.5), '2,5');
  assert.equal(normalizePhone('01 40 12 07'), '+22601401207');
  assert.equal(normalizePhone('+226 70 12 34 56'), '+22670123456');
  assert.equal(normalizePhone('0022670123456'), '+22670123456');
  assert.equal(normalizePhone('abc'), null);
  assert.equal(formatPhone('+22670123456'), '+226 70 12 34 56');
  assert.ok(isEmail('a@b.co')); assert.ok(!isEmail('a@b')); assert.ok(!isEmail('a b@c.de'));
});
