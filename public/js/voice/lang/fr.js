// Langue : français (par défaut).
// Pour ajouter une langue (mooré, dioula…) : copier ce fichier en `mos.js` / `dyu.js`,
// fournir les mêmes fonctions, puis l'enregistrer dans ./index.js.

import { toWordsFr, amountToSpeechFr, quantityToSpeechFr } from '../numbers-fr.js';
import { computeTotals } from '../../core/invoice-math.js';

const ORDINALS = ['', 'Premier', 'Deuxième', 'Troisième', 'Quatrième', 'Cinquième', 'Sixième', 'Septième', 'Huitième',
  'Neuvième', 'Dixième'];

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre',
  'novembre', 'décembre'];

const UNIT_WORDS = {
  cts: 'cartons', ct: 'carton', kg: 'kilos', g: 'grammes', l: 'litres', m: 'mètres', pcs: 'pièces', pc: 'pièce',
  sc: 'sacs', bt: 'boîtes', pqt: 'paquets', dz: 'douzaines',
};

function ordinal(i) {
  return ORDINALS[i] ? `${ORDINALS[i]} produit` : `Produit numéro ${toWordsFr(i)}`;
}

/** « Sachet 10 francs » -> « Sachet dix francs » : évite les erreurs de lecture des chiffres. */
function spokenText(s) {
  return String(s || '').replace(/\d+/g, (d) => toWordsFr(Number(d))).replace(/\s+/g, ' ').trim();
}

function spokenDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return '';
  const day = Number(m[3]);
  return `${day === 1 ? 'premier' : toWordsFr(day)} ${MONTHS[Number(m[2]) - 1]} ${toWordsFr(Number(m[1]))}`;
}

function unitWords(unit) {
  if (!unit) return '';
  const k = String(unit).trim().toLowerCase();
  return UNIT_WORDS[k] || spokenText(unit);
}

// ---------------------------------------------------------------------------
// Confirmation vocale d'un brouillon : phrases COURTES, mots simples, nombres en toutes lettres à l'oral.
// Chaque phrase existe en deux versions : `show` (chiffres, pour l'écran) et `say` (lettres, pour la voix).
// ---------------------------------------------------------------------------
const nbsp = '\u202f';
const fmtNum = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, nbsp);
const francs = (n) => `${fmtNum(n)} ${Math.abs(Math.round(n)) <= 1 ? 'franc' : 'francs'}`;
const qtyShow = (q) => (Number.isInteger(Number(q)) ? String(q) : String(q).replace('.', ','));
const VOWEL = /^[aeiouyhàâäéèêëîïôöùûü]/i;

/** Nom de la ligne tel qu'on le dit : « sacs de ciment », « kilos de riz »… sans répéter l'unité. */
function itemLabel(it) {
  const name = String(it.name || '').trim();
  const unit = String(it.unit || '').trim();
  if (!unit || name.toLowerCase().startsWith(unit.toLowerCase())) return name;
  return `${unit} ${VOWEL.test(name) ? 'd’' : 'de '}${name}`.replace('d’ ', 'd’');
}

const line = (show, say = show) => ({ show, say: spokenText(say) });
const ISSUE_ORDER = ['client', 'name', 'qty', 'price'];

export const frConfirm = {
  /**
   * Présente la facture, une seule fois, puis pose UNE question.
   * @returns {{ lines: {show:string,say:string}[], ask: {show:string,say:string}, needs: 'confirm'|'client'|'items'|'name'|'qty'|'price', index?: number }}
   */
  confirmScript(draft) {
    const items = draft.items || [];
    const lines = [];
    const client = String(draft.client || '').trim();
    if (client) lines.push(line(`Client : ${client}.`));

    const complete = items.filter((it) => it.name && Number(it.qty) > 0 && it.unit_price !== null && it.unit_price !== undefined && it.unit_price !== '');
    const multi = items.length > 1;
    items.forEach((it, index) => {
      if (!complete.includes(it)) return;
      const q = Number(it.qty);
      const label = itemLabel(it);
      lines.push({
        show: `${qtyShow(q)} ${label} à ${francs(it.unit_price)}.`,
        say: `${spokenText(`${quantityToSpeechFr(q)} ${label}`)} à ${amountToSpeechFr(it.unit_price)}.`,
      });
      if (multi) {
        const amount = Math.round(q * Number(it.unit_price));
        lines.push({ show: `Ça fait ${francs(amount)}.`, say: `Ça fait ${amountToSpeechFr(amount)}.` });
      }
      void index;
    });

    // Ce qui manque : on le dit clairement, on ne devine jamais.
    if (!client) {
      return { lines, needs: 'client', ask: line('Je n’ai pas compris le nom du client. Quel est le nom du client ?') };
    }
    if (!items.length) {
      return { lines, needs: 'items', ask: line('Je n’ai pas compris les produits. Dites par exemple : vingt sacs de ciment à cinq mille francs.') };
    }
    for (const code of ISSUE_ORDER) {
      const index = items.findIndex((it) => (code === 'name' ? !it.name : code === 'qty' ? !(Number(it.qty) > 0) : code === 'price' ? (it.unit_price === null || it.unit_price === undefined || it.unit_price === '') : false));
      if (index < 0) continue;
      const it = items[index];
      const label = it.name ? itemLabel(it).replace(/^(?:sacs?|cartons?|bidons?)\s+(?:de|d’)\s*/i, '') : `numéro ${index + 1}`;
      if (code === 'name') return { lines, needs: 'name', index, ask: line(`Je n’ai pas compris le nom du produit numéro ${index + 1}. Quel est ce produit ?`) };
      if (code === 'qty') return { lines, needs: 'qty', index, ask: line(`Il manque la quantité de ${label}. Combien ?`) };
      return { lines, needs: 'price', index, ask: line(`Il manque le prix de ${label}. Quel est le prix ?`) };
    }

    const t = computeTotals(items.map((i) => ({ ...i, qty: Number(i.qty), unit_price: Number(i.unit_price) })), draft.discount, draft.advance);
    if (t.discount > 0) lines.push({ show: `Remise : ${francs(t.discount)}.`, say: `Remise : ${amountToSpeechFr(t.discount)}.` });
    lines.push({ show: `Total : ${francs(t.total)}.`, say: `Total : ${amountToSpeechFr(t.total)}.` });
    if (t.advance > 0) {
      lines.push({ show: `Avance : ${francs(t.advance)}.`, say: `Avance : ${amountToSpeechFr(t.advance)}.` });
      lines.push({ show: `Reste à payer : ${francs(t.balance)}.`, say: `Reste à payer : ${amountToSpeechFr(t.balance)}.` });
    }
    return { lines, needs: 'confirm', ask: line('C’est bon ?') };
  },

  /** Réponse courte après une correction : on ne relit pas tout, on redonne le total et on redemande. */
  afterChangeScript(draft, change) {
    const head = [];
    const it = change?.item;
    if (change?.kind === 'price' && it) head.push(line(`C’est noté. Prix de ${itemLabel(it)} : ${francs(it.unit_price)}.`, `C’est noté. Prix de ${itemLabel(it)} : ${amountToSpeechFr(it.unit_price)}.`));
    else if (change?.kind === 'qty' && it) head.push(line(`C’est noté. ${qtyShow(it.qty)} ${itemLabel(it)}.`, `C’est noté. ${quantityToSpeechFr(it.qty)} ${itemLabel(it)}.`));
    else if (change?.kind === 'remove' && it) head.push(line(`C’est supprimé : ${itemLabel(it)}.`));
    else if (change?.kind === 'add' && it) head.push(line(`J’ai ajouté ${qtyShow(it.qty ?? 1)} ${itemLabel(it)}${it.unit_price != null ? ` à ${francs(it.unit_price)}` : ''}.`,
      `J’ai ajouté ${quantityToSpeechFr(it.qty ?? 1)} ${itemLabel(it)}${it.unit_price != null ? ` à ${amountToSpeechFr(it.unit_price)}` : ''}.`));
    else if (change?.kind === 'client') head.push(line(`C’est noté. Client : ${draft.client}.`));
    else if (change?.kind === 'discount') head.push(line(`C’est noté. Remise : ${francs(draft.discount)}.`, `C’est noté. Remise : ${amountToSpeechFr(draft.discount)}.`));
    else if (change?.kind === 'advance') head.push(line(`C’est noté. Avance : ${francs(draft.advance)}.`, `C’est noté. Avance : ${amountToSpeechFr(draft.advance)}.`));
    else if (change?.kind === 'blank') head.push(line('J’ai ajouté une ligne vide. Dites le produit, la quantité et le prix.'));
    else head.push(line('C’est noté.'));

    const full = this.confirmScript(draft);
    if (full.needs !== 'confirm') return { lines: head, needs: full.needs, index: full.index, ask: full.ask };
    const tail = full.lines.filter((l) => /^(Remise|Total|Avance|Reste)/.test(l.show));
    return { lines: [...head, ...tail], needs: 'confirm', ask: full.ask };
  },

  unknownReply: line('Je n’ai pas compris. Dites : c’est bon, ou dites ce qu’il faut changer.'),
  whichItem: line('Quel produit ? Dites son nom.'),
  correctStart: line('Que voulez-vous corriger ?'),
  correctMore: line('Autre chose à corriger ?'),
  correctDone: line('D’accord, c’est corrigé.'),
  deny: line('D’accord. Que voulez-vous changer ?'),
  silence: line('Je n’ai rien entendu. Appuyez sur le micro pour répondre.'),
};

export default {
  code: 'fr',
  locale: 'fr-FR',
  label: 'Français',
  amount: amountToSpeechFr,
  quantity: quantityToSpeechFr,
  spokenText,

  /**
   * Construit la liste de phrases lues pour une facture.
   * @param {object} inv  facture (ligne `invoices` ou instantané de message)
   * @param {{ perspective?: 'received'|'own' }} [opts]
   * @returns {string[]}
   */
  invoiceScript(inv, opts = {}) {
    const lines = [];
    const items = Array.isArray(inv.items) ? inv.items : [];

    lines.push(opts.perspective === 'own' ? 'Bonjour. Voici votre facture.' : 'Bonjour. Vous avez reçu une facture.');

    const seller = spokenText(inv.seller_name);
    if (seller) lines.push(`De la part de ${seller}.`);
    if (Number(inv.number) > 0) lines.push(`Facture numéro ${toWordsFr(Number(inv.number))}.`);
    const date = spokenDate(inv.issued_on);
    if (date) lines.push(`Établie le ${date}.`);
    const client = spokenText(inv.client_name);
    if (client) lines.push(`Client : ${client}.`);

    lines.push(`Cette facture contient ${items.length === 1 ? 'un produit' : `${toWordsFr(items.length)} produits`}.`);

    items.forEach((it, idx) => {
      const unit = unitWords(it.unit);
      const qty = quantityToSpeechFr(it.qty);
      lines.push(
        `${ordinal(idx + 1)} : ${spokenText(it.name)}. `
        + `Quantité : ${qty}${unit ? ` ${unit}` : ''}. `
        + `Prix unitaire : ${amountToSpeechFr(it.unit_price)}. `
        + `Montant : ${amountToSpeechFr(it.amount)}.`);
    });

    const discount = Number(inv.discount) || 0;
    const advance = Number(inv.advance) || 0;
    if (discount > 0) {
      lines.push(`Le sous-total est de ${amountToSpeechFr(inv.subtotal)}. Une réduction de ${amountToSpeechFr(discount)} est accordée.`);
    }
    lines.push(`Le montant total à payer est de ${amountToSpeechFr(inv.total).replace(/ francs?$/, (m) => `${m} CFA`)}.`);
    if (advance > 0) {
      lines.push(`Une avance de ${amountToSpeechFr(advance)} a déjà été payée.`);
      const balance = Number(inv.balance) || 0;
      lines.push(balance > 0 ? `Il reste ${amountToSpeechFr(balance)} à payer.` : 'La facture est entièrement payée.');
    }
    return lines;
  },

  confirm: frConfirm,

  ui: {
    listen: 'Écouter la facture',
    pause: 'Pause',
    resume: 'Reprendre',
    stop: 'Arrêter',
    restart: 'Recommencer',
    unsupported: 'La lecture vocale n’est pas disponible sur cet appareil.',
    noVoice: 'Aucune voix française n’est installée sur cet appareil. Installez-la dans les réglages Android (Synthèse vocale).',
  },
};
