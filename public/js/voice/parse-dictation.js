// Analyse d'une phrase dictée en français -> brouillon de facture.
//   « Fais une facture pour Ibrahim. Il a acheté 20 sacs de ciment à 5500 francs. »
//   -> { client: 'Ibrahim', items: [{ name: 'sacs de ciment', qty: 20, unit_price: 5500 }], ... }
//
// Analyse volontairement déterministe (pas d'IA distante) : rapide, gratuite, hors-ligne, et
// l'utilisateur relit TOUJOURS le brouillon avant de créer la facture.

import { fold, isNumberWord, wordsToNumber } from './numbers-fr.js';

const SEP = '|';

/** « 5 500 », « 5.500 », « 5 mille 500 » -> « 5500 ». */
export function normalizeDigits(input) {
  let t = String(input).replace(/[  ]/g, ' ');
  t = t.replace(/(?<![\d.,])(\d{1,3})((?:[ .]\d{3})+)(?![\d]|[.,]\d)/g, (_, a, b) => a + b.replace(/[ .]/g, ''));
  t = t.replace(/(\d+)\s+milliards?(?:\s+(\d{1,3}))?(?!\d)/gi, (_, n, m) => String(Number(n) * 1e9 + Number(m || 0)));
  t = t.replace(/(\d+)\s+millions?(?:\s+(\d{1,3}))?(?!\d)/gi, (_, n, m) => String(Number(n) * 1e6 + Number(m || 0)));
  t = t.replace(/(\d+)\s+mille(?:\s+(\d{1,3}))?(?!\d)/gi, (_, n, m) => String(Number(n) * 1000 + Number(m || 0)));
  return t;
}

const TENS_FOR_ET = new Set(['vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'septante', 'octante', 'huitante', 'nonante']);

function splitToken(tok) {
  const m = tok.match(/^([^\s]*?)([.,;:!?]*)$/u);
  return { core: m ? m[1] : tok, trail: m ? m[2] : '' };
}

function isNumberToken(core) {
  if (!core) return false;
  const parts = core.split('-');
  return parts.every((p) => isNumberWord(p));
}

/** Remplace les nombres écrits en lettres par des chiffres (le « un » isolé est conservé). */
export function numberWordsToDigits(input) {
  const toks = String(input).split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < toks.length;) {
    const { core } = splitToken(toks[i]);
    if (!isNumberToken(core)) {
      out.push(toks[i]);
      i += 1;
      continue;
    }
    const seq = [];
    let j = i;
    let trail = '';
    while (j < toks.length) {
      const t = splitToken(toks[j]);
      if (isNumberToken(t.core)) {
        seq.push(t.core);
        trail = t.trail;
        j += 1;
        if (t.trail) break; // une ponctuation termine le nombre
      } else if (fold(t.core) === 'et' && seq.length && !t.trail && j + 1 < toks.length) {
        const prev = fold(seq[seq.length - 1]).split('-').pop();
        const next = fold(splitToken(toks[j + 1]).core);
        if (TENS_FOR_ET.has(prev) && (next === 'un' || next === 'une' || next === 'onze')) {
          seq.push('et');
          j += 1;
        } else {
          break;
        }
      } else {
        break;
      }
    }
    const folded = seq.map((s) => fold(s));
    const isLoneUn = folded.length === 1 && (folded[0] === 'un' || folded[0] === 'une');
    const value = isLoneUn ? null : wordsToNumber(seq);
    if (value === null) {
      for (let k = i; k < j; k += 1) out.push(toks[k]);
    } else {
      out.push(String(value) + trail);
    }
    i = j;
  }
  return out.join(' ');
}

const CURRENCY = '(?:\\s*(?:f\\.?\\s?cfa|francs?(?:\\s+cfa)?|fcfa|cfa|f)(?=\\s|[.,;|]|$))?';
const MONEY = `(\\d+)${CURRENCY}`;

const STOP = '(?:il|elle|ils|qui|a|as|ont|achète|acheté|achete|achété|prend|pris|veut|voudrait|doit|commande|commandé|avec|voici)';
const CLIENT_END = `(?=\\s*[.,;:|]|\\s+(?:${STOP}|un|une|du|des|le|la|les)(?=\\s|[.,;:|]|$)|\\s+\\d|$)`;
const TITLE = '(?:monsieur|madame|mademoiselle|mme|mr|m\\.)\\s+';

const RE_CLIENT_FACTURE = new RegExp(
  `\\bfacture\\s+(?:pour|à|a|au\\s+nom\\s+de|de|destinée\\s+à)\\s+(?:${TITLE})?(.+?)${CLIENT_END}`, 'iu');
const RE_CLIENT_WORD = new RegExp(`\\bclient\\s+(?:${TITLE})?(.+?)${CLIENT_END}`, 'iu');
const RE_CLIENT_LEADING = /^\s*(?:pour\s+)?([\p{L}][\p{L}' -]{1,38}?)\s+(?:a|ont|prend)\s+(?:acheté|achete|pris|commandé|commande|achète)/iu;

const RE_DISCOUNT = new RegExp(`(?:avec\\s+)?(?:une\\s+)?(?:remise|réduction|reduction|rabais)\\s+(?:de\\s+)?${MONEY}`, 'iu');
const RE_ADVANCE = new RegExp(
  `(?:(?:avec\\s+)?(?:une\\s+)?(?:avance|acompte)\\s+(?:de\\s+)?|(?:a\\s+|ont\\s+)?(?:déjà\\s+)?(?:payé|versé|donné|avancé)\\s+(?:de\\s+)?)${MONEY}`, 'iu');

const RE_VERB = /(?:\b(?:il|elle|ils)\s+)?(?:\b(?:a|ont|as)\s+)?\b(?:acheté|achète|achete|achété|pris|prend|commandé|commande|veut|voudrait)\b/giu;

const RE_ITEM = new RegExp(
  `(?:(\\d+(?:[.,]\\d+)?)\\s*)?([^\\d,;.${SEP}]+?)\\s+(?:à\\s+raison\\s+de|au\\s+prix\\s+de|à|a)\\s*${MONEY}` +
  '(?:\\s+(?:chacun|chacune|pièce|piece|la\\s+pièce|par\\s+pièce|l\\x27unité|l\\x27unite|l\\x27un|le\\s+sac|le\\s+kilo|le\\s+litre|le\\s+mètre))?', 'giu');

const LEADING_NOISE = /^(?:\s|et\b|puis\b|ensuite\b|aussi\b|plus\b|encore\b|avec\b|de\b|d'|des\b|du\b|le\b|la\b|les\b|l'|un\b|une\b|deux\b)+/iu;

function titleCase(s) {
  return s.split(/(\s+|-)/).map((w) => (w.length > 0 && w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join('');
}

function cleanName(raw) {
  let n = raw.replace(new RegExp(`\\${SEP}`, 'g'), ' ').trim();
  let prev;
  do {
    prev = n;
    n = n.replace(LEADING_NOISE, '').trim();
  } while (n !== prev);
  n = n.replace(/\s+(?:chacun|chacune)$/iu, '').replace(/\s{2,}/g, ' ').trim();
  return n;
}

/**
 * @param {string} text  transcription brute
 * @param {{ corrections?: Record<string,string> }} [opts]  corrections apprises (« malia » -> « Maria »)
 */
export function parseDictation(text, opts = {}) {
  const warnings = [];
  const original = String(text || '').trim();
  if (!original) return { client: '', items: [], discount: 0, advance: 0, warnings: ['empty'], source: '' };

  let t = numberWordsToDigits(normalizeDigits(original));
  t = t.replace(/\s+/g, ' ');

  // Remise / avance (retirées du texte avant l'analyse des lignes)
  let discount = 0;
  let advance = 0;
  t = t.replace(RE_DISCOUNT, (_, n) => { discount = Number(n); return ` ${SEP} `; });
  t = t.replace(RE_ADVANCE, (_, n) => { advance = Number(n); return ` ${SEP} `; });

  // Client
  let client = '';
  let rest = t;
  for (const re of [RE_CLIENT_FACTURE, RE_CLIENT_WORD]) {
    const m = rest.match(re);
    if (m && m[1] && !/\d/.test(m[1])) {
      client = m[1].trim();
      rest = `${rest.slice(0, m.index)} ${SEP} ${rest.slice(m.index + m[0].length)}`;
      break;
    }
  }
  if (!client) {
    const m = rest.match(RE_CLIENT_LEADING);
    if (m) {
      client = m[1].trim();
      rest = rest.slice(m.index + m[1].length + m[0].slice(m[1].length).indexOf(' ') + 1);
    }
  }
  client = titleCase(client.replace(/[.:;,]+$/, '').trim());

  // Verbes d'achat -> séparateur
  rest = rest.replace(RE_VERB, ` ${SEP} `);

  // Lignes
  const items = [];
  for (const m of rest.matchAll(RE_ITEM)) {
    const qty = m[1] ? Number(m[1].replace(',', '.')) : 1;
    const name = cleanName(m[2]);
    const price = Number(m[3]);
    if (!name || !Number.isFinite(price) || !(qty > 0)) continue;
    items.push({ name, qty, unit: null, unit_price: price });
  }

  const corr = opts.corrections || {};
  for (const it of items) {
    const fixed = corr[fold(it.name)];
    if (fixed) it.name = fixed;
  }
  const cfix = corr[fold(client)];
  if (cfix) client = cfix;

  if (!client) warnings.push('no_client');
  if (!items.length) warnings.push('no_items');
  if (discount > 0 && items.length && discount > items.reduce((s, i) => s + Math.round(i.qty * i.unit_price), 0)) {
    warnings.push('discount_too_high');
  }

  return { client, items, discount, advance, warnings, source: original };
}
