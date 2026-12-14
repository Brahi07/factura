// Mémoire personnelle des produits d'un commerçant.
//  - copie locale (IndexedDB, vidée à la déconnexion et à tout changement d'utilisateur) pour répondre tout de suite ;
//  - synchronisation avec Supabase (table user_products, protégée par RLS : chaque utilisateur ne voit que la sienne) ;
//  - hors-ligne : les apprentissages sont mis en attente puis envoyés plus tard.
import * as kv from './kv.js';
import * as api from './api.js';
import { mergeProduct, learningFromInvoice } from '../voice/product-memory.js';

const CACHE = 'cache:products';
const PENDING = 'pending:products';

let products = [];
let loadedFor = null;

export const getProducts = () => products;

/** Charge la mémoire de l'utilisateur (cache d'abord, puis serveur). */
export async function loadProducts(uid) {
  if (loadedFor !== uid) { products = []; loadedFor = uid; }
  try { products = (await kv.get(CACHE)) || products; } catch { /* ignore */ }
  try {
    await flushPending();
    const rows = await api.listProducts();
    products = rows.map((r) => ({ ...r, aliases: r.aliases || [], prices: r.prices || [] }));
    await kv.set(CACHE, products);
  } catch { /* hors-ligne : on garde la copie locale */ }
  return products;
}

export function resetProducts() { products = []; loadedFor = null; }

async function flushPending() {
  const pending = (await kv.get(PENDING)) || [];
  if (!pending.length) return;
  for (let i = 0; i < pending.length; i += 30) await api.rememberProducts(pending.slice(i, i + 30));
  await kv.set(PENDING, []);
}

/** À appeler quand l'utilisateur valide une facture : mémorise produits, unités, prix et corrections. */
export async function rememberFromInvoice(items) {
  const learned = learningFromInvoice(items);
  if (!learned.length) return;
  for (const l of learned) products = mergeProduct(products, l);
  try { await kv.set(CACHE, products); } catch { /* ignore */ }
  try {
    await api.rememberProducts(learned);
  } catch (e) {
    if (e.network) {
      const pending = (await kv.get(PENDING).catch(() => [])) || [];
      await kv.set(PENDING, [...pending, ...learned].slice(-120)).catch(() => {});
    }
    // autre erreur (limite de débit…) : la copie locale reste utilisable, rien n'est perdu pour l'utilisateur
  }
}

export async function forgetProduct(id) {
  await api.deleteProduct(id);
  products = products.filter((p) => p.id !== id);
  await kv.set(CACHE, products).catch(() => {});
}
