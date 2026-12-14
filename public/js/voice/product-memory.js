// Mémoire personnelle des produits : logique pure (sans réseau), identique à la fonction SQL remember_products.
// Elle sert à mettre à jour la copie locale tout de suite (hors-ligne, ou avant le retour du serveur) et à être testée.
import { matchKey } from './product-match.js';

const MAX_PRODUCTS = 500;
const MAX_PRICES = 5;
const MAX_ALIASES = 20;

const cleanName = (s) => String(s || '').replace(/[\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
export const productKey = (name) => matchKey(name).replace(/\s+/g, ' ');

/**
 * Ajoute ou met à jour un produit dans la liste.
 * @param {Array} list  produits actuels
 * @param {{name:string, unit?:string|null, price?:number|null, heard?:string}} item
 * @param {string} [now]
 * @returns {Array} nouvelle liste (la liste d'origine n'est pas modifiée)
 */
export function mergeProduct(list, item, now = new Date().toISOString()) {
  const name = cleanName(item.name);
  const key = productKey(name);
  if (!key || /^[0-9 ]+$/.test(key)) return list;
  const unit = String(item.unit || '').trim().slice(0, 20) || null;
  const price = Number.isInteger(item.price) && item.price > 0 && item.price < 1e9 ? item.price : null;
  const heardKey = productKey(cleanName(item.heard).slice(0, 60));
  const alias = heardKey && heardKey !== key ? heardKey : null;

  const idx = list.findIndex((p) => productKey(p.name) === key);
  if (idx < 0) {
    if (list.length >= MAX_PRODUCTS) return list;
    return [{ id: null, name, unit, aliases: alias ? [alias] : [], prices: price ? [price] : [], uses: 1, last_used_at: now }, ...list];
  }
  const p = list[idx];
  const prices = price ? [price, ...p.prices.filter((x) => x !== price)].slice(0, MAX_PRICES) : p.prices;
  const aliases = alias && !p.aliases.includes(alias) ? [alias, ...p.aliases].slice(0, MAX_ALIASES) : p.aliases;
  const next = { ...p, name, unit: unit || p.unit, prices, aliases, uses: (p.uses || 0) + 1, last_used_at: now };
  return [next, ...list.filter((_, i) => i !== idx)];
}

/**
 * Ce que l'utilisateur vient de valider -> éléments à mémoriser.
 * `heard` = ce que la reconnaissance vocale avait compris ; s'il diffère du nom final, c'est une correction à apprendre.
 */
export function learningFromInvoice(items) {
  return items
    .filter((i) => i.name && String(i.name).trim())
    .map((i) => ({
      name: String(i.name).trim(),
      unit: i.unit || null,
      price: Number.isInteger(Number(i.unit_price)) && Number(i.unit_price) > 0 ? Number(i.unit_price) : null,
      heard: i.heard && productKey(i.heard) !== productKey(i.name) ? String(i.heard).trim() : '',
    }));
}

/** Meilleures suggestions de prix (les plus récents d'abord, sans doublon). */
export const priceSuggestions = (product, max = 3) => (product?.prices || []).slice(0, max);
