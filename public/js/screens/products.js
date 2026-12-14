// « Mes produits » : ce que FACTURA a retenu pour vous (noms, unités, derniers prix). Visible et supprimable.
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { toast } from '../core/toast.js';
import { messageFor } from '../core/errors.js';
import { formatCfa } from '../core/format.js';
import { topbar, confirmSheet } from '../ui/components.js';
import { currentUser } from '../services/auth.js';
import { getProducts, loadProducts, forgetProduct } from '../services/products.js';

export default async function productsScreen({ navigate }) {
  const list = h('div', { id: 'product-list' });
  const el = h('main', { class: 'screen' },
    topbar('Mes produits', { onBack: () => navigate('/profile') }),
    h('p', { class: 'hint' }, 'FACTURA retient vos produits, vos unités et vos derniers prix pour remplir vos factures plus vite. Ces informations sont à vous seul. Les anciens prix sont seulement proposés : vous confirmez toujours.'),
    list);

  function render() {
    const items = getProducts();
    if (!items.length) { list.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Rien pour le moment. Vos produits apparaîtront ici après votre première facture.'))); return; }
    list.replaceChildren(...items.map((p) => h('div', { class: 'item-card', 'data-product': p.name },
      h('div', { class: 'card-head' }, h('strong', { class: 'card-name' }, p.name), h('span', { class: 'hint' }, `${p.uses || 1} fois`)),
      h('div', { class: 'card-sub' }, [p.unit ? `Unité : ${p.unit}` : null, p.prices?.length ? `Prix : ${p.prices.slice(0, 3).map(formatCfa).join(', ')}` : null].filter(Boolean).join(' · ') || 'Pas encore de prix'),
      p.aliases?.length ? h('div', { class: 'hint' }, `Aussi dit : ${p.aliases.slice(0, 4).join(', ')}`) : null,
      p.id ? h('div', { class: 'card-actions' }, h('button', { class: 'btn small danger-outline', type: 'button', 'data-act': 'forget', onClick: async () => {
        if (!await confirmSheet({ title: 'Oublier ce produit ?', text: 'Vos factures ne changent pas.', confirmLabel: 'Oublier', danger: true })) return;
        try { await forgetProduct(p.id); render(); } catch (e) { toast(messageFor(e), { type: 'error' }); }
      } }, icon('trash', { size: 18 }), 'Oublier')) : null)));
  }
  render();
  loadProducts(currentUser().id).then(render).catch(() => {});
  return { el };
}
