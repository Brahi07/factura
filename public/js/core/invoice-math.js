// Calcul des totaux. MIROIR du trigger SQL `private.invoices_prepare` (le serveur fait foi) :
// ici on ne sert qu'à l'affichage en direct et aux factures en attente d'envoi.

export function lineAmount(qty, unitPrice) {
  return Math.round((Number(qty) || 0) * (Number(unitPrice) || 0));
}

export function computeTotals(items, discount = 0, advance = 0) {
  const lines = items.map((it) => ({ ...it, amount: lineAmount(it.qty, it.unit_price) }));
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const d = Math.max(0, Math.round(Number(discount) || 0));
  const total = subtotal - d;
  const a = Math.max(0, Math.round(Number(advance) || 0));
  return { lines, subtotal, discount: d, total, advance: a, balance: total - a };
}

/** Valide un brouillon avant envoi ; renvoie un message d'erreur en français, ou null. */
export function validateDraft({ client_name, items, discount, advance }) {
  if (!String(client_name || '').trim()) return 'Indiquez le nom du client.';
  if (!items.length) return 'Ajoutez au moins un produit.';
  for (const [i, it] of items.entries()) {
    const n = i + 1;
    if (!String(it.name || '').trim()) return `Ligne ${n} : indiquez le nom du produit.`;
    if (!(Number(it.qty) > 0)) return `Ligne ${n} : la quantité doit être supérieure à zéro.`;
    if (!(Number(it.unit_price) >= 0) || !Number.isInteger(Number(it.unit_price))) return `Ligne ${n} : le prix doit être un nombre entier de francs.`;
  }
  const t = computeTotals(items, discount, advance);
  if (t.discount > t.subtotal) return 'La remise ne peut pas dépasser le montant de la facture.';
  if (t.advance > t.total) return 'L’avance ne peut pas dépasser le total à payer.';
  return null;
}
