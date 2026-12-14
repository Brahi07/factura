// Rapprochement d'un nom entendu avec les produits mémorisés par l'utilisateur (sa mémoire personnelle).
// Fonctions pures (sans réseau) : utilisées par l'analyse de la dictée, les commandes vocales et les suggestions.
import { fold } from './numbers-fr.js';

export const CONTAINER_WORDS = ['sac', 'carton', 'tole', 'bidon', 'paquet', 'boite', 'piece', 'botte', 'barre', 'fut', 'sachet',
  'bouteille', 'casier', 'caisse', 'rouleau', 'douzaine', 'plaque', 'fagot', 'tube', 'pot', 'seau', 'cageot', 'palette',
  'bobine', 'lot', 'tas', 'bloc', 'brique', 'planche', 'panier', 'cuvette', 'barrique', 'gallon', 'jerrican', 'tonneau'];
export const MEASURE_WORDS = ['kg', 'kilo', 'gramme', 'g', 'litre', 'l', 'metre', 'm', 'tonne', 'cl', 'ml'];

/** Singulier approximatif d'un mot déjà « foldé » (sans accents, minuscules). */
export function singularWord(w) {
  if (w.length > 3 && w.endsWith('x') && /(eau|eu|au)x$/.test(w)) return w.slice(0, -1);
  if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
  return w;
}

/** Clé de comparaison : sans accents, sans majuscules, mots au singulier, espaces simplifiés. */
export function matchKey(name) {
  return fold(name).replace(/['’]/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).map(singularWord).join(' ');
}

const LINK = new Set(['de', 'du', 'des', 'd', 'le', 'la', 'les', 'l']);

/** « sacs de ciment » -> « ciment » ; « 10 tôles » -> « tole » : le cœur du nom, sans le contenant ni les articles. */
export function coreKey(name) {
  const words = matchKey(name).split(' ').filter(Boolean);
  while (words.length > 1 && (LINK.has(words[0]) || CONTAINER_WORDS.includes(words[0]) || MEASURE_WORDS.includes(words[0]))) words.shift();
  return words.filter((w, i) => !(LINK.has(w) && i === 0)).join(' ');
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length; const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    const cur = [i];
    for (let j = 1; j <= n; j += 1) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

const digitsOf = (s) => (s.match(/\d+/g) || []).join('-');

function fuzzyEqual(a, b) {
  if (a === b) return true;
  if (digitsOf(a) !== digitsOf(b)) return false; // « fer de 10 » n'est jamais « fer de 12 »
  const len = Math.min(a.length, b.length);
  if (len < 5) return false; // trop court : risque de fausses correspondances
  const max = len >= 9 ? 2 : 1;
  const cls = (c) => ('cksq'.includes(c) ? 'c' : c); // c/s/k/q : mêmes sons au début (ciment/siment)
  return levenshtein(a, b) <= max && cls(a[0]) === cls(b[0]);
}

/**
 * Cherche le produit mémorisé qui correspond à un nom.
 * @param {string} name  nom entendu ou saisi
 * @param {Array<{id?:string,name:string,unit?:string|null,aliases?:string[],prices?:number[],uses?:number}>} products
 * @returns {{ product: object, via: 'exact'|'alias'|'core'|'fuzzy' } | null}
 */
export function findProduct(name, products) {
  if (!name || !products?.length) return null;
  const k = matchKey(name);
  const c = coreKey(name);
  if (!k) return null;
  const by = (via, test) => {
    const hits = products.filter(test);
    if (!hits.length) return null;
    hits.sort((a, b) => (b.uses || 0) - (a.uses || 0));
    return { product: hits[0], via };
  };
  return by('exact', (p) => matchKey(p.name) === k)
    || by('alias', (p) => (p.aliases || []).some((a) => matchKey(a) === k))
    || by('alias', (p) => c && (p.aliases || []).some((a) => coreKey(a) === c && coreKey(a).length >= 3))
    || by('core', (p) => c && coreKey(p.name) === c)
    || by('fuzzy', (p) => c && fuzzyEqual(coreKey(p.name), c))
    || by('fuzzy', (p) => c && (p.aliases || []).some((a) => fuzzyEqual(coreKey(a), c)))
    || null;
}

/** Trouve, parmi les lignes d'une facture en cours, celle que l'utilisateur désigne (« le ciment », « les tôles »). */
export function findItemByMention(mention, items) {
  const m = coreKey(mention);
  if (!m) return -1;
  const scored = items.map((it, i) => {
    const c = coreKey(it.name || '');
    const full = matchKey(it.name || '');
    let score = 0;
    if (c === m) score = 3;
    else if (full === matchKey(mention)) score = 3;
    else if (c && (c.includes(m) || m.includes(c)) && Math.min(c.length, m.length) >= 3) score = 2;
    else if (c && fuzzyEqual(c, m)) score = 1;
    else if (c && m.split(' ').some((w) => w.length >= 4 && c.split(' ').includes(w))) score = 1;
    return { i, score };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.length ? scored[0].i : -1;
}
