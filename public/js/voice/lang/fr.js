// Langue : français (par défaut).
// Pour ajouter une langue (mooré, dioula…) : copier ce fichier en `mos.js` / `dyu.js`,
// fournir les mêmes fonctions, puis l'enregistrer dans ./index.js.

import { toWordsFr, amountToSpeechFr, quantityToSpeechFr } from '../numbers-fr.js';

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
