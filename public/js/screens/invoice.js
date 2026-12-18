// Détail d'une facture : aperçu, écoute, modification, partage (Factura, image, texte).
import { dangerIcon, confirmDanger } from '../ui/danger.js';
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { store } from '../core/store.js';
import { toast } from '../core/toast.js';
import { messageFor } from '../core/errors.js';
import { computeTotals } from '../core/invoice-math.js';
import { todayIso, invoiceNumber } from '../core/format.js';
import { invoiceCard, invoiceView } from '../ui/invoice-card.js';
import { listenControls, stopAllReaders } from '../ui/listen-controls.js';
import { openSheet, confirmSheet } from '../ui/components.js';
import { contactPicker } from '../ui/contact-picker.js';
import { invoiceToPng, invoiceToText } from '../ui/invoice-image.js';
import { invoiceToPdfBlob } from '../ui/invoice-pdf.js';
import { downloadBlob, printInvoice } from '../ui/files.js';
import { getInvoice, sendMessage } from '../services/api.js';
import { getOutboxItem, removeFromOutbox, flushOutbox } from '../services/outbox.js';
import * as kv from '../services/kv.js';
import { currentUser } from '../services/auth.js';
import { uuid, isUuid } from '../core/dom.js';
import { trackUsage } from '../services/analytics.js';

export default async function invoiceScreen({ params, query, navigate, back }) {
  const profile = store.get('profile') || {};
  const el = h('main', { class: 'screen no-nav' });
  el.append(h('div', { class: 'skeleton', style: { height: '480px' } }));

  let row = null;
  let pendingItem = null;
  let note = null;

  const outbox = await getOutboxItem(params.id);
  if (outbox) {
    pendingItem = outbox;
    const p = outbox.payload;
    const t = computeTotals(p.items, p.discount, p.advance);
    row = { ...p, ...t, items: t.lines, number: 0, id: null };
  } else if (isUuid(params.id)) {
    try {
      row = await getInvoice(params.id);
      if (row) await kv.set(`cache:invoice:${params.id}`, row);
    } catch (e) {
      row = await kv.get(`cache:invoice:${params.id}`);
      if (!row) { el.replaceChildren(h('div', { class: 'empty' }, h('p', null, messageFor(e)), h('button', { class: 'btn small', type: 'button', onClick: () => navigate('/history') }, 'Retour'))); return { el }; }
      note = 'Hors connexion : version enregistrée sur cet appareil.';
    }
  }
  if (!row) {
    el.replaceChildren(h('div', { class: 'empty' }, h('p', null, 'Facture introuvable.'), h('a', { class: 'btn small', href: '#/history' }, 'Retour à l’historique')));
    return { el };
  }

  const view = invoiceView(row, profile);
  if (!view.issued_on) view.issued_on = todayIso();

  // ----- Partage -----
  async function sendToConversation(target, sheet) {
    try {
      await sendMessage({ conversation_id: target.conversationId, sender_id: currentUser().id, kind: 'invoice', invoice_id: row.id, client_id: uuid() });
      sheet.close();
      toast(`Facture envoyée à ${target.name}`, { type: 'success' });
      navigate(`/chat/${target.conversationId}`);
    } catch (e) { toast(messageFor(e), { type: 'error' }); }
  }

  function share() {
    if (pendingItem) { toast('Cette facture sera partageable dès son envoi au serveur.', { type: 'info' }); return; }
    const picker = contactPicker((t) => sendToConversation(t, sheet));
    const content = h('div', null,
      h('h2', null, 'Partager la facture'),
      h('p', { class: 'hint' }, 'Le destinataire pourra l’écouter dans Factura.'),
      picker,
      h('div', { class: 'divider', style: { margin: '14px 0' } }),
      h('button', { class: 'option', type: 'button', id: 'share-png', onClick: shareImage }, h('span', { class: 'ic' }, icon('image', { size: 22 })), h('span', null, 'Envoyer en image', h('small', null, 'WhatsApp, SMS, email…'))),
      h('button', { class: 'option', type: 'button', id: 'share-pdf', onClick: sharePdf }, h('span', { class: 'ic' }, icon('file', { size: 22 })), h('span', null, 'Envoyer en PDF', h('small', null, 'Facture à imprimer'))),
      h('button', { class: 'option', type: 'button', onClick: copyText }, h('span', { class: 'ic' }, icon('copy', { size: 22 })), h('span', null, 'Copier le texte')));
    const sheet = openSheet(content);
  }

  const fileName = (ext) => `Facture-${view.number ? invoiceNumber(view.number) : 'brouillon'}-${String(view.client_name || '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}.${ext}`;

  async function makeFile(kind) {
    const blob = kind === 'pdf' ? invoiceToPdfBlob(view) : await invoiceToPng(view);
    return { blob, file: new File([blob], fileName(kind), { type: kind === 'pdf' ? 'application/pdf' : 'image/png' }) };
  }
  async function download(kind) {
    try {
      const { blob, file } = await makeFile(kind);
      downloadBlob(blob, file.name);
      trackUsage('download');
      toast(kind === 'pdf' ? 'PDF enregistré.' : 'Image enregistrée.', { type: 'success' });
    } catch { toast('Téléchargement impossible.', { type: 'error' }); }
  }
  async function shareFile(kind) {
    try {
      const { blob, file } = await makeFile(kind);
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: `Facture ${view.client_name}` }); trackUsage('share'); return; }
      downloadBlob(blob, file.name);
      trackUsage('share');
      toast('Fichier enregistré : joignez-le dans WhatsApp ou un message.', { type: 'success' });
    } catch (e) { if (e?.name !== 'AbortError') toast('Partage impossible.', { type: 'error' }); }
  }
  const shareImage = () => shareFile('png');
  const sharePdf = () => shareFile('pdf');

  async function copyText() {
    try { await navigator.clipboard.writeText(invoiceToText(view)); toast('Texte copié.', { type: 'success' }); }
    catch { toast('Copie impossible sur cet appareil.', { type: 'error' }); }
  }

  async function discardPending() {
    if (await confirmDanger({ title: 'Supprimer cette facture ?', text: 'Elle n’a pas encore été envoyée au serveur : elle sera définitivement perdue.', voice: 'Vous allez supprimer cette facture. Elle sera perdue.', yesLabel: 'Supprimer' })) {
      await removeFromOutbox(params.id);
      navigate('/history', { replace: true });
    }
  }

  const header = h('div', { class: 'topbar', style: { justifyContent: 'space-between' } },
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Retour', onClick: () => back('/history') }, icon('arrow-left')),
    query.created ? h('div', { class: 'created-flag' }, 'Facture créée', icon('check', { size: 24, strokeWidth: 3 })) : null);

  const actions = h('div', { class: 'stack', style: { marginTop: '22px' } },
    listenControls(() => view, { perspective: 'own' }),
    h('button', { class: 'btn outline upper', type: 'button', disabled: !!pendingItem, onClick: () => navigate(`/invoice/${row.id}/edit`) }, icon('pencil', { size: 22 }), 'Modifier'),
    h('button', { class: 'btn upper', type: 'button', id: 'share', onClick: share }, icon('share', { size: 22 }), 'Partager'),
    h('div', { class: 'file-actions' },
      h('button', { class: 'btn outline small', type: 'button', id: 'dl-png', onClick: () => download('png') }, icon('image', { size: 20 }), 'Image'),
      h('button', { class: 'btn outline small', type: 'button', id: 'dl-pdf', onClick: () => download('pdf') }, icon('download', { size: 20 }), 'PDF'),
      h('button', { class: 'btn outline small', type: 'button', id: 'print', onClick: () => printInvoice(view) }, icon('printer', { size: 20 }), 'Imprimer')));

  el.replaceChildren(header,
    note ? h('div', { class: 'banner warn' }, icon('wifioff', { size: 20 }), h('span', null, note)) : null,
    pendingItem ? h('div', { class: `banner ${pendingItem.status === 'failed' ? 'error' : 'warn'}` }, icon('clock', { size: 20 }),
      h('div', null, pendingItem.status === 'failed'
        ? `Cette facture a été refusée par le serveur (${messageFor({ code: pendingItem.error })}).`
        : 'Enregistrée sur votre téléphone, en attente d’envoi. Le numéro officiel sera attribué à l’envoi.',
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small outline', type: 'button', onClick: async () => { await flushOutbox(); navigate('/history'); } }, 'Réessayer'),
        dangerIcon({ name: 'trash', label: 'Supprimer cette facture', dataAct: 'discard', onClick: discardPending })))) : null,
    invoiceCard(view, { pending: !!pendingItem }),
    actions);

  return { el, destroy: stopAllReaders };
}
