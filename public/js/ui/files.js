// Téléchargement et impression de factures (sans bibliothèque, compatible avec la CSP de l'application).
import { h } from '../core/dom.js';
import { invoiceCard } from './invoice-card.js';

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, style: { display: 'none' } });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Impression : la facture est dessinée dans #print-root et la feuille de style « print » masque le reste de l'application.
 * (Pas d'iframe ni de PDF intégré : la CSP de l'application les interdit.)
 */
export function printInvoice(view) {
  document.getElementById('print-root')?.remove();
  const root = h('div', { id: 'print-root', 'aria-hidden': 'true' }, invoiceCard(view, {}));
  document.body.append(root);
  document.documentElement.classList.add('printing');
  const cleanup = () => { document.documentElement.classList.remove('printing'); root.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => { window.print(); setTimeout(() => { if (document.getElementById('print-root')) cleanup(); }, 60000); }, 50);
}
