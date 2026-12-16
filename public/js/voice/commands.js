// Comprendre les réponses simples de l'utilisateur pendant la confirmation vocale :
//   « C'est bon. »  « Le prix du ciment est 6000. »  « Ajoute 5 sacs de riz. »  « Supprime les tôles. »
// Analyse déterministe (gratuite, hors-ligne pour cette partie) ; ce qui n'est pas compris est signalé, jamais deviné.
import { fold } from './numbers-fr.js';
import { numberWordsToDigits, normalizeDigits, parseDictation } from './parse-dictation.js';
import { findItemByMention, matchKey } from './product-match.js';

const CONFIRM = /^(?:(?:oui|ouais|ok|okay|d['’]accord|bien sur|exactement|parfait|voila|tres bien|bon|c['’]est|ca)\b[\s,]*)*(?:c['’]?est\s+(?:bon|correct|juste|ca|bien|parfait|exact)|ca\s+(?:va|est\s+bon|est\s+correct|marche)|(?:oui|ouais|ok|okay|d['’]accord|valide|confirme|confirmer|valider|parfait|correct|exact|bon|nickel|enregistre|enregistrer|cree|creer|termine|terminer|go|vas-y|vas y|tres bien|bien sur))(?:\s+(?:la\s+facture|merci|svp|c['’]est\s+bon|c['’]est\s+ca))?[\s.!]*$/;
const DENY = /^(?:non|pas\s+(?:bon|ca|correct|juste|exact)|c['’]est\s+(?:faux|pas\s+(?:bon|ca|correct|juste))|ce\s+n['’]est\s+pas\s+(?:bon|ca)|faux|erreur|corrige|corriger|je\s+veux\s+corriger|il\s+y\s+a\s+une\s+erreur)[\s.!]*$/;
const CANCEL = /^(?:annule|annuler|laisse\s+tomber|arrete|arreter|stop|quitte|recommence|on\s+arrete)[\s.!]*$/;
const REPEAT = /^(?:repete|repeter|repetez|encore|redis|relis|relire|pardon|quoi|comment|je\s+n['’]ai\s+pas\s+compris|plus\s+lentement)[\s.!?]*$/;

const REMOVE = /^(?:supprime|supprimer|enleve|enlever|retire|retirer|efface|effacer|annule|enlevez|supprimez|retirez|ote|otez)\s+(?:moi\s+)?(.+)$/;
const ADD = /^(?:ajoute|ajouter|ajoutez|rajoute|rajouter|mets|mettez|met|il\s+faut\s+ajouter|je\s+veux\s+ajouter|ajoute-moi|ajoute\s+moi|et\s+aussi|aussi)\s+(.+)$/;
const SET_CLIENT = /^(?:change|changer|modifie|modifier|corrige|corriger)\s+(?:le\s+)?nom\s+(?:du\s+)?client\s*[,:]?\s*(?:c['’]est|en|par|:)?\s*(.+)$|^(?:le\s+)?(?:nom\s+du\s+)?client\s+(?:c['’]est|est|:)?\s*(.+)$|^(?:c['’]est\s+pour|la\s+facture\s+est\s+pour|facture\s+pour|pour)\s+(.+)$|^(?:change|changer|modifie|modifier|corrige|corriger)\s+(?:le\s+)?(?:nom\s+du\s+)?client\s+(?:en|par|pour|:)?\s*(.+)$/;
const DISCOUNT = /(?:remise|reduction|rabais)\s+(?:de\s+|est\s+(?:de\s+)?|:)?\s*(\d+)/;
const ADVANCE = /(?:avance|acompte)\s+(?:de\s+|est\s+(?:de\s+)?|:)?\s*(\d+)|(?:il\s+|elle\s+)?a\s+(?:deja\s+)?(?:paye|verse|donne)\s+(?:de\s+)?(\d+)/;
const PRICE_WORD = /\b(?:prix|coute|coûte|vaut|tarif)\b/;
const QTY_WORD = /\b(?:quantite|nombre)\b/;

const strip = (s) => fold(s).replace(/[’]/g, "'").replace(/[.!?]+$/g, '').replace(/\s+/g, ' ').trim();

/** Convertit les nombres en lettres et enlève les espaces des milliers (« 6 000 » -> 6000). */
function digits(text) {
  return numberWordsToDigits(normalizeDigits(String(text))).replace(/\s+/g, ' ').trim();
}

const monetary = (s) => {
  const m = String(s).match(/(\d+(?:[.,]\d+)?)(?:\s*(?:f\.?\s?cfa|francs?|fcfa|cfa|f))?\s*$/i);
  return m ? Number(m[1].replace(',', '.')) : null;
};

/**
 * @param {string} heard  ce que l'utilisateur a dit
 * @param {{ items: Array<{name:string,qty:number|null,unit?:string|null,unit_price:number|null}>, client?: string }} draft
 * @param {{ products?: Array }} [opts]  mémoire personnelle (pour reconnaître un produit ajouté)
 * @returns {{ type: string, [k: string]: any }}
 *   confirm | deny | cancel | repeat | set_price{index,price} | set_qty{index,qty} | remove{index} | add{items} |
 *   set_client{name} | set_discount{amount} | set_advance{amount} | unknown | ambiguous{reason}
 */
export function interpretCommand(heard, draft, opts = {}) {
  const raw = String(heard || '').trim();
  if (!raw) return { type: 'unknown' };
  const t = strip(raw);
  const items = draft?.items || [];

  if (CONFIRM.test(t)) return { type: 'confirm' };
  if (DENY.test(t)) return { type: 'deny' };
  if (CANCEL.test(t)) return { type: 'cancel' };
  if (REPEAT.test(t)) return { type: 'repeat' };

  const d = digits(t);

  // Remise / avance
  let m = d.match(DISCOUNT);
  if (m) return { type: 'set_discount', amount: Number(m[1]) };
  m = d.match(ADVANCE);
  if (m) return { type: 'set_advance', amount: Number(m[1] || m[2]) };

  // Ajouter un produit vide à remplir (« ajoute un autre produit »)
  if (/^(?:ajoute|ajouter|rajoute|mets|met)\s+(?:un|une)\s+(?:autre\s+|nouveau\s+|nouvelle\s+)?(?:produit|article|ligne)\s*$/.test(t)) return { type: 'add_blank' };

  // Client
  m = t.match(SET_CLIENT);
  if (m && !/\d/.test(m.slice(1).find(Boolean) || '')) {
    const name = (m[1] || m[2] || m[3] || m[4] || '').trim();
    if (name && name.split(' ').length <= 5) return { type: 'set_client', name: name.replace(/\b\w/g, (c) => c.toUpperCase()) };
  }

  // Supprimer
  m = t.match(REMOVE);
  if (m) {
    const target = m[1].replace(/^(?:le|la|les|l'|un|une|des|du|ligne|produit)\s+/g, '').replace(/^(?:ligne|produit)\s+/, '');
    const num = d.match(/(?:ligne|produit|numero)\s+(\d+)/) || t.match(/\b(premier|deuxieme|troisieme|quatrieme|cinquieme|dernier)\b/);
    let index = -1;
    if (num) index = ordinalIndex(num[1], items.length);
    if (index < 0) index = findItemByMention(target, items);
    if (index >= 0) return { type: 'remove', index };
    if (/\b(tout|tous|toutes)\b/.test(t)) return { type: 'ambiguous', reason: 'remove_all' };
    return { type: 'ambiguous', reason: 'no_such_item', mention: target };
  }

  // Ajouter : on réutilise l'analyseur de dictée sur la suite de la phrase
  m = t.match(ADD);
  if (m && /\d|\b(?:un|une)\b/.test(d)) {
    const parsed = parseDictation(`${digits(m[1])}`, { products: opts.products });
    const good = parsed.items.filter((i) => i.name);
    // « mets 25 sacs de ciment » : le produit existe déjà -> c'est une correction de quantité, pas une nouvelle ligne
    if (good.length === 1 && /^(?:mets|met|mettez)\b/.test(t) && good[0].qty > 0 && good[0].unit_price === null) {
      const idx = findItemByMention(good[0].name, items);
      if (idx >= 0) return { type: 'set_qty', index: idx, qty: good[0].qty };
    }
    if (good.length) return { type: 'add', items: good };
  }

  // Prix : « le prix du ciment est 6000 », « ciment 6000 », « change le prix des tôles à 3500 »
  const price = monetary(d);
  const hasPriceWord = PRICE_WORD.test(t);
  const hasQtyWord = QTY_WORD.test(t);
  if (price !== null && !hasQtyWord) {
    const mention = d
      .replace(/(?:change|changer|modifie|modifier|corrige|corriger|mets|met|mettez|le|la|les|l'|du|des|de|d')\s*(?=prix|tarif)/g, ' ')
      .replace(/\b(?:prix|tarif|est|coute|vaut|a|à|pour|passe|devient|c'est|mets|met|change|modifie|corrige|le|la|les|du|des|de|l')\b/g, ' ')
      .replace(/\d[\d.,]*\s*(?:f\.?\s?cfa|francs?|fcfa|cfa|f)?/g, ' ').replace(/\s+/g, ' ').trim();
    let index = mention ? findItemByMention(mention, items) : -1;
    if (index < 0 && !mention && items.length === 1 && (hasPriceWord || /^\d/.test(d) || /^(?:c'est|a)\s+\d/.test(t))) index = 0;
    if (index >= 0) return { type: 'set_price', index, price };
    if (mention || hasPriceWord || items.length > 1) return { type: 'ambiguous', reason: items.length > 1 && !mention ? 'which_item' : (mention ? 'no_such_item' : 'which_item'), mention, price };
  }

  // Quantité : « mets 25 sacs de ciment », « la quantité du ciment est 25 », « il y a 15 tôles »
  const qm = d.match(/(?:quantite|nombre)\s+(?:du|de la|des|de|d')?\s*([a-zà-ÿ' -]+?)\s+(?:est|=|a|à|passe a)?\s*(\d+(?:[.,]\d+)?)/)
    || d.match(/^(?:mets|met|change|changer|modifie|modifier|corrige|corriger|il\s+y\s+a|ca\s+fait|c'est)\s+(\d+(?:[.,]\d+)?)\s+([a-zà-ÿ' -]+)$/);
  if (qm) {
    const swapped = /^\d/.test(qm[1]);
    const n = Number((swapped ? qm[1] : qm[2]).replace(',', '.'));
    const mention = (swapped ? qm[2] : qm[1]).replace(/\s+(?:de|d')\s*$/, '').trim();
    const index = findItemByMention(mention, items);
    if (index >= 0 && n > 0) return { type: 'set_qty', index, qty: n };
    return { type: 'ambiguous', reason: items.length > 1 ? 'which_item' : 'no_such_item', mention };
  }
  // « 25 sacs de ciment » seul : quantité d'un produit existant
  const solo = d.match(/^(\d+(?:[.,]\d+)?)\s+([a-zà-ÿ' -]+)$/);
  if (solo) {
    const index = findItemByMention(solo[2], items);
    if (index >= 0) return { type: 'set_qty', index, qty: Number(solo[1].replace(',', '.')) };
  }

  return { type: 'unknown' };
}

function ordinalIndex(word, n) {
  const map = { premier: 0, deuxieme: 1, troisieme: 2, quatrieme: 3, cinquieme: 4 };
  if (/^\d+$/.test(word)) { const i = Number(word) - 1; return i >= 0 && i < n ? i : -1; }
  if (word === 'dernier') return n - 1;
  return word in map && map[word] < n ? map[word] : -1;
}

export { matchKey };
