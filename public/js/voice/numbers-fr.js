// Nombres français : entier -> lettres (pour la lecture vocale) et mots -> entier (pour la dictée).
// Orthographe rectifiée 1990 évitée : on suit l'usage courant (traits d'union, « et un », accords de vingt/cent).

const UNITS = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze',
  'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];

/** 0..99 */
function below100(n) {
  if (n < 20) return UNITS[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  if (t <= 6) {
    if (u === 0) return TENS[t];
    if (u === 1) return `${TENS[t]} et un`;
    return `${TENS[t]}-${UNITS[u]}`;
  }
  if (t === 7) { // soixante-dix .. soixante-dix-neuf
    if (u === 1) return 'soixante et onze';
    return `soixante-${UNITS[10 + u]}`;
  }
  if (t === 8) { // quatre-vingts .. quatre-vingt-dix-neuf
    if (u === 0) return 'quatre-vingts';
    return `quatre-vingt-${UNITS[u]}`;
  }
  // 90..99
  return `quatre-vingt-${UNITS[10 + u]}`;
}

/** 0..999 ; `final` : le groupe termine le nombre (accord de « cents » et « quatre-vingts ») */
function below1000(n, final) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  let out = '';
  if (h > 0) {
    out = h === 1 ? 'cent' : `${UNITS[h]} cent`;
    if (h > 1 && r === 0 && final) out += 's';
  }
  if (r > 0) {
    let rest = below100(r);
    // « quatre-vingts » perd son s quand il est suivi d'autre chose (déjà géré), ou si non final (ex. 80 000)
    if (r === 80 && !final) rest = 'quatre-vingt';
    out = out ? `${out} ${rest}` : rest;
  } else if (h === 0) {
    out = 'zéro';
  }
  return out;
}

/** Entier positif/négatif (|n| < 10^15) en lettres. */
export function toWordsFr(value) {
  let n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return '';
  if (n === 0) return 'zéro';
  if (n < 0) return `moins ${toWordsFr(-n)}`;
  if (n >= 1e15) return String(n);

  const groups = [
    { v: Math.floor(n / 1e12) % 1000, one: 'billion', many: 'billions' },
    { v: Math.floor(n / 1e9) % 1000, one: 'milliard', many: 'milliards' },
    { v: Math.floor(n / 1e6) % 1000, one: 'million', many: 'millions' },
    { v: Math.floor(n / 1e3) % 1000, one: 'mille', many: 'mille' },
    { v: n % 1000, one: '', many: '' },
  ];
  const parts = [];
  groups.forEach((g, i) => {
    if (g.v === 0) return;
    const last = i === groups.length - 1;
    if (g.one === 'mille') {
      parts.push(g.v === 1 ? 'mille' : `${below1000(g.v, false)} mille`);
    } else if (last) {
      parts.push(below1000(g.v, true));
    } else {
      parts.push(`${below1000(g.v, false)} ${g.v === 1 ? g.one : g.many}`);
    }
  });
  return parts.join(' ');
}

/** Montant en francs CFA, prêt à être prononcé : « cent dix mille francs ». */
export function amountToSpeechFr(value, { currency = true } = {}) {
  const n = Math.round(Number(value));
  const words = toWordsFr(n);
  if (!currency) return words;
  return `${words} ${Math.abs(n) <= 1 ? 'franc' : 'francs'}`;
}

/** Quantité éventuellement décimale : 2,5 -> « deux virgule cinq ». */
export function quantityToSpeechFr(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  if (Number.isInteger(n)) return toWordsFr(n);
  const [intPart, decPart = ''] = String(Math.round(n * 1000) / 1000).split('.');
  const digits = decPart.split('').map((d) => UNITS[Number(d)]).join(' ');
  return `${toWordsFr(Number(intPart))} virgule ${digits}`;
}

// ---------------------------------------------------------------------------
// Mots -> nombre (dictée)
// ---------------------------------------------------------------------------

export function fold(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const SMALL = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
};
const TENS_WORDS = {
  vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60,
  septante: 70, octante: 80, huitante: 80, nonante: 90,
};

export function isNumberWord(w) {
  const f = fold(w);
  return f in SMALL || f in TENS_WORDS || f === 'cent' || f === 'cents' || f === 'mille' || f === 'million'
    || f === 'millions' || f === 'milliard' || f === 'milliards';
}

/**
 * Convertit une suite de mots-nombres (déjà découpée) en entier.
 * Renvoie null si la suite n'est pas un nombre valide.
 */
export function wordsToNumber(words) {
  const toks = words.flatMap((w) => fold(w).split('-')).filter((t) => t && t !== 'et');
  if (!toks.length) return null;
  let total = 0;
  let current = 0;
  let sawAny = false;
  for (let i = 0; i < toks.length; i += 1) {
    const t = toks[i];
    if (t in SMALL) {
      current += SMALL[t];
    } else if (t in TENS_WORDS) {
      if ((t === 'vingt' || t === 'vingts') && toks[i - 1] === 'quatre' && current % 10 === 4) {
        current += 76; // quatre (4) + 76 = 80
      } else {
        current += TENS_WORDS[t];
      }
    } else if (t === 'cent' || t === 'cents') {
      current = (current === 0 ? 1 : current) * 100;
    } else if (t === 'mille') {
      total += (current === 0 ? 1 : current) * 1000;
      current = 0;
    } else if (t === 'million' || t === 'millions') {
      total += (current === 0 ? 1 : current) * 1e6;
      current = 0;
    } else if (t === 'milliard' || t === 'milliards') {
      total += (current === 0 ? 1 : current) * 1e9;
      current = 0;
    } else {
      return null;
    }
    sawAny = true;
  }
  return sawAny ? total + current : null;
}
