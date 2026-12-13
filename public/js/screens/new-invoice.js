// Création (par la voix ou au clavier) et modification d'une facture.
//   1. Dictée : « Fais une facture pour Ibrahim. Il a acheté 20 sacs de ciment à 5500 francs. »
//   2. Brouillon relisible et modifiable (on ne crée JAMAIS une facture sans relecture)
//   3. Création : en ligne -> serveur ; hors ligne -> file d'attente locale, envoyée plus tard.
import { h, uuid, isUuid } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { store } from '../core/store.js';
import { toast } from '../core/toast.js';
import { messageFor } from '../core/errors.js';
import { formatCfa, formatDuration, todayIso } from '../core/format.js';
import { computeTotals, validateDraft } from '../core/invoice-math.js';
import { DictationSession, recognitionSupported } from '../voice/recognizer.js';
import { parseDictation } from '../voice/parse-dictation.js';
import { createInvoice, getInvoice, updateInvoice } from '../services/api.js';
import { enqueueInvoice } from '../services/outbox.js';
import { currentUser } from '../services/auth.js';
import { correctionMap, learnFromEdit, shareIfAllowed } from '../services/corrections.js';
import { confirmSheet } from '../ui/components.js';

const ERR = {
  'not-allowed': 'Le micro est bloqué. Autorisez-le dans les réglages du navigateur, puis réessayez.',
  'service-not-allowed': 'Le micro est bloqué. Autorisez-le dans les réglages du navigateur.',
  'audio-capture': 'Aucun micro détecté sur cet appareil.',
  network: 'La dictée vocale nécessite une connexion Internet. Vous pouvez saisir la facture au clavier.',
  unsupported: 'La dictée vocale n’est pas disponible sur ce navigateur. Utilisez la saisie au clavier.',
  start_failed: 'Impossible de démarrer le micro.',
};

const emptyItem = () => ({ name: '', qty: '1', unit: '', price: '' });

export default async function newInvoice({ params, navigate, back }) {
  const editingId = params.id && isUuid(params.id) ? params.id : null;
  const uid = currentUser().id;
  const root = h('main', { class: 'screen no-nav' });

  let draft = { client_name: '', items: [emptyItem()], discount: '', advance: '', note: '' };
  let source = 'manual';
  let dictatedNames = [];
  let clientId = uuid();
  let session = null;
  let saving = false;

  const toNum = (s) => Number(String(s ?? '').replace(/\s/g, '').replace(',', '.'));
  const toInt = (s) => Number(String(s ?? '').replace(/\D/g, '')) || 0;
  const cleanItems = () => draft.items
    .filter((i) => i.name.trim() || i.price || (i.qty && i.qty !== '1'))
    .map((i) => ({ name: i.name.trim(), qty: toNum(i.qty), unit: i.unit.trim() || null, unit_price: toInt(i.price) }));

  // ======================= ÉTAPE 1 : DICTÉE =======================
  function renderDictate() {
    session?.cancel();
    const supported = recognitionSupported();
    const example = h('p', { class: 'example' }, 'Exemple : « Fais une facture pour Ibrahim. Il a acheté 20 sacs de ciment à 5500 francs. »');
    const err = h('p', { class: 'error-text', role: 'alert', style: { maxWidth: '320px' } });

    const micBtn = h('button', { class: 'mic-big', type: 'button', 'aria-label': 'Appuyer pour parler' }, icon('mic', { size: 72, strokeWidth: 2 }));
    micBtn.addEventListener('click', startListening);

    const typed = h('textarea', { class: 'input', placeholder: 'Écrivez la phrase ici…', 'aria-label': 'Phrase décrivant la facture', maxlength: 1200, style: { maxWidth: '420px' } });

    root.replaceChildren(
      h('header', { class: 'topbar' }, h('h1', null, 'Nouvelle facture'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onClick: () => back('/home') }, icon('x'))),
      h('div', { class: 'dictate' },
        example,
        supported ? micBtn : h('div', { style: { width: '100%', display: 'grid', justifyItems: 'center', gap: '12px' } }, typed,
          h('button', { class: 'btn', type: 'button', style: { maxWidth: '420px' }, onClick: () => analyze(typed.value) }, 'Créer le brouillon')),
        err,
        h('button', { class: 'alt', type: 'button', onClick: () => { source = 'manual'; renderEditor(); } }, 'Saisir la facture à la main'),
      ));
  }

  function startListening() {
    const transcript = h('div', { class: 'transcript', 'aria-live': 'polite' }, h('span', { class: 'interim' }, 'Je vous écoute…'));
    const live = h('div', { class: 'mic-big live', role: 'status' }, h('span', null, '● En cours'));
    const pauseBtn = h('button', { class: 'btn outline', type: 'button' }, icon('pause', { size: 22 }), 'Pause');
    const doneBtn = h('button', { class: 'btn', type: 'button' }, icon('square', { size: 20 }), 'Terminer');
    const err = h('p', { class: 'error-text', role: 'alert' });
    const cancel = h('button', { class: 'alt', type: 'button' }, 'Annuler');

    session = new DictationSession({
      lang: 'fr-FR',
      onText: (fin, interim) => {
        transcript.replaceChildren(fin ? fin : '', interim ? h('span', { class: 'interim' }, ` ${interim}`) : '', !fin && !interim ? h('span', { class: 'interim' }, 'Je vous écoute…') : '');
      },
      onState: (s) => {
        live.classList.toggle('paused', s === 'paused');
        live.replaceChildren(h('span', null, s === 'paused' ? '❚❚ En pause' : '● En cours'));
        pauseBtn.replaceChildren(icon(s === 'paused' ? 'play' : 'pause', { size: 22 }), s === 'paused' ? 'Reprendre' : 'Pause');
      },
      onError: (code) => { err.textContent = ERR[code] || 'Erreur de reconnaissance vocale.'; if (code === 'not-allowed' || code === 'unsupported' || code === 'audio-capture') { session.cancel(); setTimeout(renderDictate, 100); toast(ERR[code], { type: 'error', duration: 6000 }); } },
    });

    pauseBtn.addEventListener('click', () => (session.state === 'paused' ? session.resume() : session.pause()));
    doneBtn.addEventListener('click', () => { const text = session.finish(); analyze(text); });
    cancel.addEventListener('click', () => { session.cancel(); renderDictate(); });

    root.replaceChildren(
      h('header', { class: 'topbar' }, h('h1', null, 'Nouvelle facture'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onClick: () => { session.cancel(); back('/home'); } }, icon('x'))),
      h('div', { class: 'dictate', style: { minHeight: 'auto', paddingTop: '24px' } },
        h('p', { class: 'example' }, 'Exemple : « Fais une facture pour Ibrahim. Il a acheté 20 sacs de ciment à 5500 francs. »'),
        live, transcript, err,
        h('div', { class: 'actions' }, pauseBtn, doneBtn), cancel));
    session.start();
  }

  function analyze(text) {
    const t = String(text || '').trim();
    if (!t) { toast('Je n’ai rien entendu. Réessayez en parlant près du micro.', { type: 'error' }); renderDictate(); return; }
    const r = parseDictation(t, { corrections: correctionMap(uid) });
    source = 'voice';
    dictatedNames = r.items.map((i) => i.name);
    draft = {
      client_name: r.client,
      items: r.items.length ? r.items.map((i) => ({ name: i.name, qty: String(i.qty).replace('.', ','), unit: '', price: String(i.unit_price) })) : [emptyItem()],
      discount: r.discount ? String(r.discount) : '', advance: r.advance ? String(r.advance) : '', note: '',
    };
    renderEditor({ heard: t, warnings: r.warnings });
  }

  // ======================= ÉTAPE 2 : ÉDITEUR =======================
  function renderEditor(info = null) {
    const totalsBox = h('div', { class: 'totals-box', 'aria-live': 'polite' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    const list = h('div');
    const saveBtn = h('button', { class: 'btn upper', type: 'button' }, icon('check', { size: 22 }), editingId ? 'Enregistrer' : 'Créer la facture');

    const clientInput = h('input', { class: 'input', id: 'client', value: draft.client_name, maxlength: 120, placeholder: 'Nom du client', autocomplete: 'off', 'aria-required': 'true' });
    clientInput.addEventListener('input', () => { draft.client_name = clientInput.value; clientInput.classList.remove('invalid'); });

    const discountInput = h('input', { class: 'input', id: 'discount', inputmode: 'numeric', value: draft.discount, placeholder: '0' });
    const advanceInput = h('input', { class: 'input', id: 'advance', inputmode: 'numeric', value: draft.advance, placeholder: '0' });
    discountInput.addEventListener('input', () => { draft.discount = discountInput.value.replace(/\D/g, ''); discountInput.value = draft.discount; updateTotals(); });
    advanceInput.addEventListener('input', () => { draft.advance = advanceInput.value.replace(/\D/g, ''); advanceInput.value = draft.advance; updateTotals(); });

    function updateTotals() {
      const items = cleanItems();
      const t = computeTotals(items, toInt(draft.discount), toInt(draft.advance));
      totalsBox.replaceChildren(
        h('div', { class: 'r' }, h('span', null, 'Sous-total'), h('span', null, formatCfa(t.subtotal))),
        t.discount ? h('div', { class: 'r' }, h('span', null, 'Remise'), h('span', null, `-${formatCfa(t.discount)}`)) : null,
        h('div', { class: 'r' }, h('strong', null, 'TOTAL'), h('span', { class: 'big' }, formatCfa(t.total))),
        t.advance ? h('div', { class: 'r' }, h('span', null, 'Avance'), h('span', null, `-${formatCfa(t.advance)}`)) : null,
        t.advance ? h('div', { class: 'r' }, h('strong', null, 'Reste à payer'), h('strong', null, formatCfa(t.balance))) : null);
      draft.items.forEach((it, i) => {
        const lt = list.querySelector(`[data-line="${i}"]`);
        if (lt) lt.textContent = formatCfa(Math.round((toNum(it.qty) || 0) * toInt(it.price)));
      });
    }

    function renderItems() {
      list.replaceChildren(...draft.items.map((it, i) => {
        const name = h('input', { class: 'input', value: it.name, placeholder: 'Produit (ex. sacs de ciment)', maxlength: 120, 'aria-label': `Produit ${i + 1}`, autocomplete: 'off' });
        const qty = h('input', { class: 'input', value: it.qty, inputmode: 'decimal', 'aria-label': `Quantité ${i + 1}`, placeholder: 'Qté' });
        const unit = h('input', { class: 'input', value: it.unit, maxlength: 12, 'aria-label': `Unité ${i + 1}`, placeholder: 'Unité' });
        const price = h('input', { class: 'input', value: it.price, inputmode: 'numeric', 'aria-label': `Prix unitaire ${i + 1}`, placeholder: 'Prix (F)' });
        name.addEventListener('input', () => { it.name = name.value; updateTotals(); });
        qty.addEventListener('input', () => { it.qty = qty.value.replace(/[^\d.,]/g, ''); qty.value = it.qty; updateTotals(); });
        unit.addEventListener('input', () => { it.unit = unit.value; });
        price.addEventListener('input', () => { it.price = price.value.replace(/\D/g, ''); price.value = it.price; updateTotals(); });
        return h('div', { class: 'item-card' },
          name,
          h('div', { class: 'row2' }, qty, unit, price),
          h('div', { class: 'line-total' },
            h('span', null, 'Montant'),
            h('strong', { 'data-line': i }, formatCfa(Math.round((toNum(it.qty) || 0) * toInt(it.price)))),
            draft.items.length > 1 ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Supprimer la ligne ${i + 1}`, onClick: () => { draft.items.splice(i, 1); renderItems(); updateTotals(); } }, icon('trash', { size: 22 })) : null));
      }));
    }

    saveBtn.addEventListener('click', save);

    async function save() {
      if (saving) return;
      const items = cleanItems();
      const bad = validateDraft({ client_name: draft.client_name, items, discount: toInt(draft.discount), advance: toInt(draft.advance) });
      if (bad) { err.textContent = bad; if (!draft.client_name.trim()) clientInput.classList.add('invalid'); err.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      err.textContent = '';
      saving = true; saveBtn.disabled = true; saveBtn.replaceChildren(h('span', { class: 'spinner' }));
      const body = { client_name: draft.client_name.trim(), items, discount: toInt(draft.discount), advance: toInt(draft.advance), note: draft.note.trim() || null };
      try {
        if (editingId) {
          const row = await updateInvoice(editingId, body);
          toast('Facture mise à jour.', { type: 'success' });
          navigate(`/invoice/${row.id}`, { replace: true });
          return;
        }
        const payload = { ...body, owner_id: uid, client_id: clientId, issued_on: todayIso(), source };
        let targetId = clientId;
        try {
          const row = await createInvoice(payload);
          targetId = row.id;
        } catch (e) {
          if (!e.network) throw e;
          await enqueueInvoice(payload); // hors-ligne : sauvegarde locale, envoi automatique plus tard
          toast('Hors connexion : facture enregistrée, elle sera envoyée automatiquement.', { duration: 5000 });
        }
        if (source === 'voice') {
          learnFromEdit(uid, dictatedNames, items.map((i) => i.name));
          shareIfAllowed(uid, store.get('profile')?.improve_opt_in);
        }
        navigate(`/invoice/${targetId}?created=1`, { replace: true });
      } catch (e) {
        err.textContent = messageFor(e);
        err.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } finally {
        saving = false; saveBtn.disabled = false;
        saveBtn.replaceChildren(icon('check', { size: 22 }), editingId ? 'Enregistrer' : 'Créer la facture');
      }
    }

    const heard = info?.heard ? h('div', { class: 'banner' }, icon('mic', { size: 20 }),
      h('div', null, h('strong', null, 'Vérifiez ce que j’ai compris. '), h('span', null, `« ${info.heard} »`),
        info.warnings?.includes('no_client') ? h('div', null, '→ Indiquez le nom du client.') : null,
        info.warnings?.includes('no_items') ? h('div', null, '→ Je n’ai pas reconnu de produit avec un prix : ajoutez-les ci-dessous.') : null)) : null;

    root.replaceChildren(
      h('header', { class: 'topbar' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Retour', onClick: async () => {
          const dirty = draft.client_name || cleanItems().length;
          if (!dirty || await confirmSheet({ title: 'Abandonner cette facture ?', text: 'Les informations saisies seront perdues.', confirmLabel: 'Abandonner', danger: true })) back('/home');
        } }, icon('arrow-left')),
        h('h1', null, editingId ? 'Modifier la facture' : 'Vérifier la facture')),
      heard,
      h('div', { class: 'field' }, h('label', { for: 'client' }, 'Client'), clientInput),
      h('div', { class: 'label', style: { marginBottom: '8px' } }, 'Produits'),
      list,
      h('button', { class: 'btn outline small', type: 'button', style: { margin: '0 0 18px' }, onClick: () => { draft.items.push(emptyItem()); renderItems(); list.lastElementChild?.querySelector('input')?.focus(); } }, icon('plus', { size: 20 }), 'Ajouter un produit'),
      h('div', { class: 'two' },
        h('div', { class: 'field' }, h('label', { for: 'discount' }, 'Remise (F)'), discountInput),
        h('div', { class: 'field' }, h('label', { for: 'advance' }, 'Avance versée (F)'), advanceInput)),
      totalsBox, err, saveBtn);
    renderItems();
    updateTotals();
    if (!draft.client_name && !editingId) clientInput.focus();
  }

  // ======================= DÉMARRAGE =======================
  if (editingId) {
    root.replaceChildren(h('div', { class: 'skeleton', style: { height: '300px' } }));
    try {
      const inv = await getInvoice(editingId);
      if (!inv) { navigate('/history', { replace: true }); return { el: root }; }
      draft = {
        client_name: inv.client_name,
        items: inv.items.map((i) => ({ name: i.name, qty: String(i.qty).replace('.', ','), unit: i.unit || '', price: String(i.unit_price) })),
        discount: inv.discount ? String(inv.discount) : '', advance: inv.advance ? String(inv.advance) : '', note: inv.note || '',
      };
      renderEditor();
    } catch (e) {
      root.replaceChildren(h('div', { class: 'empty' }, h('p', null, e.network ? 'La modification nécessite une connexion Internet.' : messageFor(e)), h('button', { class: 'btn small', type: 'button', onClick: () => back('/history') }, 'Retour')));
    }
  } else renderDictate();

  return { el: root, destroy() { session?.cancel(); } };
}
