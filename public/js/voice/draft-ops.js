// Opérations sur le brouillon de facture (fonctions pures) : appliquer une commande vocale, calculer les totaux.
// L'interface et les tests utilisent exactement les mêmes fonctions.
import { computeTotals } from '../core/invoice-math.js';
import { titleCaseName } from './names.js';

/** Brouillon structuré à partir du résultat de parseDictation. `heard` garde ce qui a été compris à l'oreille. */
export function draftFromParse(parsed) {
  return {
    client: parsed.client || '',
    items: parsed.items.map((i) => ({
      name: i.name, qty: i.qty, unit: i.unit || null, unit_price: i.unit_price, heard: i.heard || i.rawName || i.name,
      suggested_prices: i.suggested_prices || [], known: i.known || null,
    })),
    discount: parsed.discount || 0,
    advance: parsed.advance || 0,
  };
}

/** Totaux affichés : seules les lignes complètes comptent (une ligne sans prix ne vaut pas zéro, elle est « à préciser »). */
export function draftTotals(draft) {
  const items = draft.items.map((i) => ({ ...i, qty: Number(i.qty) || 0, unit_price: Number(i.unit_price) || 0 }));
  return computeTotals(items, draft.discount, draft.advance);
}

export const isComplete = (i) => !!String(i.name || '').trim() && Number(i.qty) > 0 && i.unit_price !== null && i.unit_price !== undefined && i.unit_price !== '' && Number.isFinite(Number(i.unit_price));

/**
 * Applique une commande interprétée (voir commands.js) au brouillon.
 * @returns {{ draft: object, change: { kind: string, item?: object } | null, error?: string }}
 */
export function applyCommand(draft, cmd) {
  const d = { ...draft, items: draft.items.map((i) => ({ ...i })) };
  switch (cmd.type) {
    case 'set_price': {
      const it = d.items[cmd.index];
      if (!it) return { draft, change: null, error: 'no_item' };
      it.unit_price = cmd.price;
      return { draft: d, change: { kind: 'price', item: it } };
    }
    case 'set_qty': {
      const it = d.items[cmd.index];
      if (!it) return { draft, change: null, error: 'no_item' };
      it.qty = cmd.qty;
      return { draft: d, change: { kind: 'qty', item: it } };
    }
    case 'remove': {
      const it = d.items[cmd.index];
      if (!it) return { draft, change: null, error: 'no_item' };
      d.items.splice(cmd.index, 1);
      return { draft: d, change: { kind: 'remove', item: it } };
    }
    case 'add': {
      const added = cmd.items.map((i) => ({
        name: i.name, qty: i.qty, unit: i.unit || null, unit_price: i.unit_price, heard: i.heard || i.name,
        suggested_prices: i.suggested_prices || [], known: i.known || null,
      }));
      d.items.push(...added);
      return { draft: d, change: { kind: 'add', item: added[0] } };
    }
    case 'add_blank': {
      const blank = { name: '', qty: 1, unit: null, unit_price: null, heard: '', suggested_prices: [], known: null, editing: true };
      d.items.push(blank);
      return { draft: d, change: { kind: 'blank', item: blank } };
    }
    case 'set_client':
      d.client = titleCaseName(cmd.name);
      return { draft: d, change: { kind: 'client' } };
    case 'set_discount':
      d.discount = cmd.amount;
      return { draft: d, change: { kind: 'discount' } };
    case 'set_advance':
      d.advance = cmd.amount;
      return { draft: d, change: { kind: 'advance' } };
    default:
      return { draft, change: null, error: 'unsupported' };
  }
}
