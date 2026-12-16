// Préparation du texte avant synthèse : phrases courtes, ponctuation claire, pas de symboles lus à voix haute.
const MAX = 150; // au-delà, une phrase est coupée à une virgule ou à un « et » (plus naturel et plus rapide à générer)

export function prepareForSpeech(text) {
  let s = String(text ?? '');
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ');
  s = s.replace(/\bF\s?CFA\b/gi, 'francs CFA').replace(/\bN°\s?/g, 'numéro ').replace(/\s[—–]\s/g, ', ').replace(/[→•·]/g, ', ');
  s = s.replace(/\s+/g, ' ').trim();
  if (s && !/[.!?…:;]$/.test(s)) s += '.';
  return s;
}

/** Coupe une phrase trop longue en morceaux ≤ max, de préférence à une virgule, sinon à « et/puis/avec ». */
export function splitLong(sentence, max = MAX) {
  const out = [];
  let rest = sentence.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '));
    if (cut < max * 0.4) {
      const m = [...window.matchAll(/ (et|puis|avec|mais) /g)].pop();
      cut = m ? m.index : window.lastIndexOf(' ');
    }
    if (cut < 20) cut = window.lastIndexOf(' ');
    if (cut < 1) cut = max;
    out.push(rest.slice(0, cut + 1).trim().replace(/[,;]$/, '.'));
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Liste de phrases -> segments prêts à être synthétisés (jamais vides, jamais trop longs). */
export function toSegments(sentences, { max = MAX, limit = 60 } = {}) {
  const segs = [];
  for (const raw of sentences) {
    const p = prepareForSpeech(raw);
    if (!p) continue;
    segs.push(...splitLong(p, max));
    if (segs.length >= limit) break;
  }
  return segs.slice(0, limit);
}
