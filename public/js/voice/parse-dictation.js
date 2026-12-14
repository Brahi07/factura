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


// ---------------------------------------------------------------------------
// Analyse d'une dictée complète. La dictée arrive presque toujours SANS ponctuation (reconnaissance vocale) :
//   « Ibrahim 20 sacs de ciment à 5500 francs 10 tôles à 4000 francs »
// L'analyse repose donc sur les nombres et les mots-clés, jamais sur les virgules ou les points.
// ---------------------------------------------------------------------------
import { findProduct, CONTAINER_WORDS, MEASURE_WORDS, singularWord, matchKey } from './product-match.js';

const CURRENCY_WORDS = new Set(['franc', 'francs', 'fcfa', 'cfa', 'f', 'xof']);
const PRICE_LEAD = new Set(['a', 'à']);
const FILLERS = new Set(['et', 'puis', 'ensuite', 'aussi', 'plus', 'encore', 'avec', 'voici', 'euh', 'alors', 'donc', 'ben', 'bon',
  'voila', 'voilà', 'il', 'elle', 'ils', 'qui', 'sinon', 'apres', 'après', 'enfin']);
const VERBS = new Set(['acheté', 'achete', 'achète', 'acheter', 'achété', 'pris', 'prend', 'prends', 'veut', 'voudrait', 'commande',
  'commandé', 'commandes', 'prendre']);
const TOTAL_WORDS = new Set(['fait', 'total', 'soit', 'montant', 'egale', 'égale', 'égal', 'egal']);
const PRICE_SUFFIX = new Set(['chacun', 'chacune', 'piece', 'pièce', 'unite', 'unité', 'unitaire', 'pièces', 'pieces']);
const ARTICLES = new Set(['un', 'une', 'des', 'du', 'de', 'd', 'le', 'la', 'les', 'l']);
const CLIENT_PREFIX = new Set(['pour', 'chez', 'a', 'à', 'au', 'nom', 'de', 'client', 'cliente', 'monsieur', 'madame', 'mademoiselle',
  'mr', 'mme', 'm', 'mlle', 'le', 'la', 'facture', 'une', 'un', 'fais', 'fait', 'faire', 'cree', 'crée', 'créer', 'creer', 'moi',
  'nouvelle', 'prepare', 'prépare', 'etablis', 'établis', 'ecris', 'écris', 's', 'il', 'te', 'plait', 'plaît', 'vous', 'svp', 'pour']);
const CLIENT_STOP = new Set(['il', 'elle', 'ils', 'qui', 'avec', 'pour', 'et', 'a', 'ont', 'as', 'veut', 'voudrait', 'prend', 'prends', ...VERBS]);
const MEASURE_SET = new Set(MEASURE_WORDS);

const isNum = (t) => t.num !== null;
const isCurrency = (t) => !!t && CURRENCY_WORDS.has(t.f);

function tokenize(text) {
  const out = [];
  for (const raw of String(text).split(/\s+/).filter(Boolean)) {
    const m = raw.match(/^([\s\S]*?)([.,;:!?]*)$/u);
    let core = m ? m[1] : raw;
    const punct = m ? m[2] : '';
    // « 5500F » -> « 5500 » + « F »
    const glued = core.match(/^(\d+(?:[.,]\d+)?)(f|fcfa|cfa|francs?)$/iu);
    const parts = glued ? [glued[1], glued[2]] : [core];
    parts.forEach((p, i) => {
      if (!p) return;
      const isLast = i === parts.length - 1;
      const num = /^\d+(?:[.,]\d+)?$/.test(p) ? Number(p.replace(',', '.')) : null;
      out.push({ t: p, f: fold(p).replace(/^[«"'(]+|[»")]+$/g, ''), num, punct: isLast ? punct : '' });
    });
    // « d'avance » / « l'unité » : on garde le mot entier, l'apostrophe ne coupe pas les mots
  }
  return out;
}

const titleCase = (s) => s.split(/(\s+|-)/).map((w) => (w.length > 0 && w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join('');

/** Pluriel simple pour les contenants et unités usuels : « 10 tôle » -> « 10 tôles ». */
function adjustPlural(word, qty) {
  const f = singularWord(fold(word));
  const known = CONTAINER_WORDS.includes(f) || MEASURE_WORDS.includes(f);
  if (!known || /^\d/.test(word) || !(qty > 0)) return word;
  const plural = qty > 1;
  const base = word.toLowerCase();
  const sing = base.length > 3 && base.endsWith('s') ? base.slice(0, -1) : base;
  if (['kg', 'g', 'l', 'm', 'cl', 'ml'].includes(f)) return base;
  return plural ? `${sing}s` : sing;
}

function stripArticles(words) {
  const w = [...words];
  while (w.length > 1 && ARTICLES.has(fold(w[0]).replace(/'$/, ''))) w.shift();
  return w;
}

/** Transforme les mots d'une ligne en { name, unit }. */
function buildName(words, qty) {
  let w = stripArticles(words.filter(Boolean));
  if (w.length) w[0] = w[0].replace(/^(?:l|d)['’]/i, '') || w[0];
  if (!w.length) return { name: '', unit: null };
  const first = singularWord(fold(w[0]));
  let unit = null;
  if (qty !== null) {
    if (MEASURE_SET.has(first) && w.length >= 2 && ['de', 'd', 'du', 'des'].includes(fold(w[1]).replace(/'$/, ''))) {
      unit = adjustPlural(w[0], qty);
      w = stripArticles(w.slice(2));
      if (!w.length) return { name: unit, unit };
    } else if (CONTAINER_WORDS.includes(first)) {
      w[0] = adjustPlural(w[0], qty);
      unit = w[0];
    }
  }
  return { name: w.join(' ').replace(/\s{2,}/g, ' ').trim(), unit };
}

const RE_MONEY = '(\\d+)(?:\\s*(?:f\\.?\\s?cfa|francs?(?:\\s+cfa)?|fcfa|cfa|f)(?=\\s|[.,;]|$))?';
const RE_DISCOUNT_A = new RegExp(`(?:avec\\s+)?(?:une\\s+)?(?:remise|réduction|reduction|rabais)\\s+(?:de\\s+|d['’]\\s*)?${RE_MONEY}`, 'iu');
const RE_DISCOUNT_B = new RegExp(`${RE_MONEY}\\s+(?:de|d['’])\\s*(?:remise|réduction|reduction|rabais)`, 'iu');
const RE_ADVANCE_A = new RegExp(`(?:(?:avec\\s+)?(?:une\\s+)?(?:avance|acompte)\\s+(?:de\\s+|d['’]\\s*)?|(?:a\\s+|ont\\s+)?(?:déjà\\s+|deja\\s+)?(?:payé|paye|versé|verse|donné|donne|avancé|avance)\\s+(?:de\\s+)?)${RE_MONEY}`, 'iu');
const RE_ADVANCE_B = new RegExp(`${RE_MONEY}\\s+(?:de|d['’])\\s*(?:avance|acompte)`, 'iu');

const RE_LEAD = /^\s*(?:(?:s['’]il\s+(?:vous|te)\s+pla[iî]t|euh+|alors|bon|voilà|voila)[\s,]+)*(?:(?:fais|fait|faire|crée|cree|créer|creer|prépare|prepare|établis|etablis|écris|ecris|donne|donnez)(?:[- ]moi)?\s+)?(?:une\s+|la\s+)?(?:nouvelle\s+)?facture\b[\s,:]*/iu;

/**
 * Analyse une dictée.
 * @param {string} text
 * @param {{ corrections?: Record<string,string>, products?: Array }} [opts]
 *   corrections : noms de clients appris ; products : mémoire personnelle de produits de l'utilisateur
 * @returns {{ client:string, items:Array<{name:string,qty:number|null,unit:string|null,unit_price:number|null,known?:object,suggested_prices?:number[]}>,
 *            discount:number, advance:number, warnings:string[], issues:Array<{code:string,index?:number}>, source:string }}
 */
export function parseDictation(text, opts = {}) {
  const original = String(text || '').trim();
  const empty = { client: '', items: [], discount: 0, advance: 0, warnings: ['empty'], issues: [], source: original };
  if (!original) return empty;

  let t = numberWordsToDigits(normalizeDigits(original)).replace(/\s+/g, ' ').trim();

  // 1) Remise et avance : retirées du texte avant la recherche des produits
  let discount = 0;
  let advance = 0;
  for (const re of [RE_DISCOUNT_A, RE_DISCOUNT_B]) t = t.replace(re, (_, n) => { discount = Number(n); return ' '; });
  for (const re of [RE_ADVANCE_A, RE_ADVANCE_B]) t = t.replace(re, (_, n) => { advance = Number(n); return ' '; });

  // 2) Début de phrase : « fais une facture pour »
  const explicitClient = /^\s*(?:(?:[\p{L}]+\s+){0,4})?(?:facture\s+(?:pour|au\s+nom\s+de|de)|pour\s|client\s|chez\s|monsieur|madame)/iu.test(t);
  t = t.replace(RE_LEAD, '').trim();
  let toks = tokenize(t);
  const hasNumbers = toks.some((x) => isNum(x));

  // 3) Client : les mots avant le premier nombre / verbe / pronom / ponctuation
  let client = '';
  let start = 0;
  while (start < toks.length && CLIENT_PREFIX.has(toks[start].f) && !isNum(toks[start]) && start < 6) {
    const stop = toks[start].punct;
    start += 1;
    if (stop) break;
  }
  const nameWords = [];
  let k = start;
  for (; k < toks.length; k += 1) {
    const tk = toks[k];
    if (isNum(tk) || CLIENT_STOP.has(tk.f) || isCurrency(tk)) break;
    if (nameWords.length && ARTICLES.has(tk.f)) break; // « Awa un sac de riz »
    nameWords.push(tk.t);
    if (tk.punct) { k += 1; break; }
    if (nameWords.length >= 5) { k += 1; break; }
  }
  const nextTok = toks[k];
  // « ciment à 5500 francs » : le mot est un produit suivi de son prix, pas un client
  const looksLikeProduct = nameWords.length > 0 && nextTok && ((PRICE_LEAD.has(nextTok.f) && toks[k + 1] && isNum(toks[k + 1]))
    || (isNum(nextTok) && isCurrency(toks[k + 1]) && start === 0 && !toks[start]?.punct)
    || findProduct(nameWords.join(' '), Array.isArray(opts.products) ? opts.products : []));
  // « Ibrahim 20 sacs » ou « Ibrahim a acheté … » -> client trouvé ; « 20 sacs … » -> pas de client
  if (!hasNumbers && !explicitClient) nameWords.length = 0; // aucune donnée de facture : pas de client deviné
  if (nameWords.length && !looksLikeProduct && !(nameWords.length === 1 && ARTICLES.has(fold(nameWords[0])))) {
    client = nameWords.join(' ');
    start = k;
  } else {
    start = nameWords.length ? start : start;
  }
  // « Il a acheté », « a pris » juste après le client
  while (start < toks.length && (CLIENT_STOP.has(toks[start].f) || VERBS.has(toks[start].f)) && !isNum(toks[start]) && start < toks.length - 1) start += 1;
  void nextTok;
  toks = toks.slice(start);

  // 4) Lignes de produits (machine à états)
  const items = [];
  let cur = null;
  let trailingClient = '';
  const PRICE_LEAD_PHRASES = (i) => {
    // renvoie le nombre de mots « à », « au prix de », « à raison de », « prix » juste avant le nombre i
    const p1 = toks[i - 1]?.f;
    const p2 = toks[i - 2]?.f;
    const p3 = toks[i - 3]?.f;
    if (PRICE_LEAD.has(p1)) return 1;
    if (p1 === 'de' && (p2 === 'prix' || p2 === 'raison')) return p3 === 'au' || p3 === 'a' || p3 === 'à' ? 3 : 2;
    if (p1 === 'prix' || p1 === '=') return 1;
    return 0;
  };
  const startItem = (qty) => { cur = { qty, words: [], price: null, bare: false, afterPrice: false }; };
  const finish = () => {
    if (!cur) return;
    if (cur.words.length || cur.price !== null) items.push(cur);
    cur = null;
  };

  for (let i = 0; i < toks.length; i += 1) {
    const tk = toks[i];
    const prev = toks[i - 1];
    const next = toks[i + 1];

    // Phrases de total : « Ça fait 110000 », « total 150000 » : on ignore le nombre
    if (TOTAL_WORDS.has(tk.f) && !isNum(tk)) {
      let j = i + 1;
      if (toks[j] && (toks[j].f === 'de' || toks[j].f === 'd')) j += 1;
      if (toks[j] && isNum(toks[j])) {
        j += 1;
        if (isCurrency(toks[j])) { j += 1; if (toks[j]?.f === 'cfa') j += 1; }
        i = j - 1;
        continue;
      }
    }

    if (isNum(tk)) {
      const lead = PRICE_LEAD_PHRASES(i);
      const nextIsCurrency = isCurrency(next);
      const nextIsMeasure = !!next && MEASURE_SET.has(singularWord(next.f)) && !nextIsCurrency;
      const afterDe = !lead && ['de', 'du', 'd', 'n°', 'numero'].includes(prev?.f || '');
      const priceCtx = lead > 0 || nextIsCurrency;

      if (cur && cur.words.length && cur.price === null) {
        if (!priceCtx && (afterDe || nextIsMeasure)) { cur.words.push(tk.t); continue; } // « fer de 12 », « 50 kg »
        if (!priceCtx && next && PRICE_LEAD.has(next.f) && cur.qty === null) { cur.qty = tk.num; continue; } // « tôles 10 à 4000 »
        if (lead) for (let n = 0; n < lead; n += 1) cur.words.pop();
        cur.price = tk.num; cur.bare = !priceCtx;
        if (nextIsCurrency) { i += 1; if (toks[i + 1]?.f === 'cfa') i += 1; }
        cur.afterPrice = true;
        continue;
      }
      if (cur && cur.words.length && cur.price !== null && cur.bare && priceCtx) {
        // Le premier nombre « nu » faisait partie du nom (« fer 12 4500 francs ») : on le remet dans le nom
        cur.words.push(String(cur.price));
        cur.price = tk.num; cur.bare = false;
        if (nextIsCurrency) { i += 1; if (toks[i + 1]?.f === 'cfa') i += 1; }
        continue;
      }
      if (cur && !cur.words.length && cur.qty !== null && cur.price === null && priceCtx) {
        // « 20 à 5500 » : quantité et prix sans nom
        cur.price = tk.num;
        if (nextIsCurrency) i += 1;
        continue;
      }
      if (priceCtx && (!cur || cur.price !== null)) {
        // prix orphelin (« 5500 francs » sans produit) : ligne sans nom, à compléter
        finish(); startItem(null); cur.price = tk.num; cur.afterPrice = true;
        if (nextIsCurrency) i += 1;
        continue;
      }
      // sinon : c'est une quantité -> nouvelle ligne
      finish();
      startItem(tk.num);
      continue;
    }

    // Après un prix : « chacun », « pièce », « francs cfa »…
    if (cur?.afterPrice && (PRICE_SUFFIX.has(tk.f) || isCurrency(tk) || (tk.f === 'la' && PRICE_SUFFIX.has(next?.f)) || (tk.f === 'l' || tk.f === "l'unite"))) continue;

    // Client en fin de phrase : « … pour Ibrahim »
    if (cur?.price !== null && cur && (tk.f === 'pour' || tk.f === 'chez' || tk.f === 'client' || (tk.f === 'au' && next?.f === 'nom'))) {
      const w = [];
      let j = i + 1;
      while (j < toks.length && ['de', 'client', 'nom', 'monsieur', 'madame', 'mme', 'mr'].includes(toks[j].f)) j += 1;
      for (; j < toks.length && !isNum(toks[j]); j += 1) { w.push(toks[j].t); if (toks[j].punct) break; }
      if (w.length && !ARTICLES.has(fold(w[0])) && w.length <= 4) { trailingClient = w.join(' '); i = j; continue; }
    }

    if (tk.f === 'ca' && next?.f === 'fait') continue; // « ça fait 110000 »
    if (FILLERS.has(tk.f) && (!cur || !cur.words.length || cur.afterPrice)) { if (cur?.afterPrice) { finish(); } continue; }
    if (VERBS.has(tk.f) && (!cur || !cur.words.length)) continue;
    if ((tk.f === 'a' || tk.f === 'ont') && next && (isNum(next) || VERBS.has(next.f)) && (!cur || !cur.words.length)) continue;
    if ((tk.f === 'un' || tk.f === 'une') && (!cur || cur.price !== null || (!cur.words.length && cur.qty === null))) {
      if (next && !isNum(next) && !isCurrency(next)) { finish(); startItem(1); continue; }
    }

    if (cur?.afterPrice) finish();
    if (!cur) startItem(null);
    cur.words.push(tk.t);
  }
  finish();
  if (!hasNumbers) items.length = 0; // aucune quantité ni prix : ce n'est pas une facture

  if (!client && trailingClient) client = trailingClient;

  // 5) Noms, unités, pluriels
  const memory = Array.isArray(opts.products) ? opts.products : [];
  const out = items.map((c) => {
    const { name, unit } = buildName(c.words, c.qty);
    const item = { name, qty: c.qty, unit, unit_price: c.price, heard: name };
    if (!name) item.name = '';
    const known = name ? findProduct(name, memory) : null;
    if (known) {
      item.name = known.product.name;
      item.known = { id: known.product.id || null, via: known.via };
      if (!item.unit && known.product.unit) item.unit = known.product.unit;
      if (item.unit_price === null && known.product.prices?.length) item.suggested_prices = [...known.product.prices];
    }
    return item;
  });

  // Corrections apprises de noms de clients (« malia » -> « Maria »)
  const corr = opts.corrections || {};
  client = titleCase(client.replace(/[.:;,]+$/, '').trim());
  const cfix = corr[fold(client)];
  if (cfix) client = cfix;
  for (const it of out) { const fixed = corr[matchKey(it.name)]; if (fixed && !it.known) it.name = fixed; }

  // 6) Ce qui manque ou n'est pas compris : jamais de valeur inventée
  const issues = [];
  if (!client) issues.push({ code: 'client' });
  out.forEach((it, index) => {
    if (!it.name) issues.push({ code: 'name', index });
    if (it.qty === null) issues.push({ code: 'qty', index });
    if (it.unit_price === null) issues.push({ code: 'price', index });
  });
  const warnings = [];
  if (!client) warnings.push('no_client');
  if (!out.length) { warnings.push('no_items'); }
  const subtotal = out.reduce((s, i) => s + Math.round((i.qty || 0) * (i.unit_price || 0)), 0);
  if (discount > 0 && out.length && discount > subtotal && out.every((i) => i.qty !== null && i.unit_price !== null)) warnings.push('discount_too_high');

  return { client, items: out, discount, advance, warnings, issues, source: original };
}
