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
import { validateDraft } from '../core/invoice-math.js';
import { DictationSession, recognitionSupported, listenOnce } from '../voice/recognizer.js';
import { say, stopSpeaking, speechSupported, unlockAudio } from '../voice/speak.js';
import { speedButton } from '../ui/speed-control.js';
import { spinner } from '../ui/spinner.js';
import { dangerIcon } from '../ui/danger.js';
import { VoiceAssistant } from '../voice/assistant.js';
import { draftFromParse, draftTotals, isComplete } from '../voice/draft-ops.js';
import { interpretCommand } from '../voice/commands.js';
import { applyCommand } from '../voice/draft-ops.js';
import { getProducts, rememberFromInvoice } from '../services/products.js';
import { findProduct } from '../voice/product-match.js';
import { parseDictation } from '../voice/parse-dictation.js';
import { createInvoice, getInvoice, updateInvoice } from '../services/api.js';
import { enqueueInvoice } from '../services/outbox.js';
import { currentUser } from '../services/auth.js';
import { correctionMap, learnFromEdit, shareIfAllowed } from '../services/corrections.js';
import { confirmSheet } from '../ui/components.js';
import { trackUsage } from '../services/analytics.js';

const ERR = {
  'not-allowed': 'Le micro est bloqué. Autorisez-le dans les réglages du navigateur, puis réessayez.',
  'service-not-allowed': 'Le micro est bloqué. Autorisez-le dans les réglages du navigateur.',
  'audio-capture': 'Aucun micro détecté sur cet appareil.',
  network: 'La dictée vocale nécessite une connexion Internet. Vous pouvez saisir la facture au clavier.',
  unsupported: 'La dictée vocale n’est pas disponible sur ce navigateur. Utilisez la saisie au clavier.',
  start_failed: 'Impossible de démarrer le micro.',
  incomplete: 'La reconnaissance vocale n’a pas pu terminer. Appuyez sur Reprendre et répétez la fin de votre phrase.',
};

const emptyItem = () => ({ name: '', qty: 1, unit: null, unit_price: null, heard: '', suggested_prices: [], editing: true });

export default async function newInvoice({ params, navigate, back }) {
  const editingId = params.id && isUuid(params.id) ? params.id : null;
  const uid = currentUser().id;
  const root = h('main', { class: 'screen no-nav' });

  // Brouillon : même forme que l'assistant vocal (client, lignes {name, qty, unit, unit_price, heard…}, remise, avance)
  let draft = { client: '', items: [], discount: 0, advance: 0, note: '' };
  let source = 'manual';
  let dictatedNames = [];
  let clientId = uuid();
  let session = null;
  let saving = false;

  const toInt = (s) => Number(String(s ?? '').replace(/\D/g, '')) || 0;
  const cleanItems = () => draft.items
    .filter((i) => String(i.name || '').trim() || i.unit_price != null)
    .map((i) => ({ name: String(i.name || '').trim(), qty: i.qty == null ? 0 : Number(i.qty), unit: String(i.unit || '').trim() || null, unit_price: i.unit_price == null ? NaN : Number(i.unit_price) }));

  // ======================= ÉTAPE 1 : DICTÉE =======================
  function renderDictate() {
    session?.cancel();
    const supported = recognitionSupported();
    const example = h('p', { class: 'example' }, 'Exemple : « Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs. »');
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
          h('button', { class: 'btn', type: 'button', style: { maxWidth: '420px' }, onClick: () => analyze(typed.value) }, 'Créer la facture')),
        err,
        h('button', { class: 'alt', type: 'button', onClick: () => { source = 'manual'; renderEditor(); } }, 'Saisir la facture à la main'),
      ));
  }

  function startListening() {
    const transcript = h('div', { class: 'transcript', 'aria-live': 'polite' }, h('span', { class: 'interim' }, 'Je vous écoute…'));
    const live = h('div', { class: 'mic-big live', role: 'status' }, h('span', null, '● En cours'));
    const pauseBtn = h('button', { class: 'btn outline', type: 'button' }, icon('pause', { size: 22 }), 'Pause');
    // Désactivé tant que la reconnaissance vocale n'a pas RÉELLEMENT terminé (événement de fin + résultats définitifs reçus).
    const doneBtn = h('button', { class: 'btn', type: 'button', id: 'create-voice', disabled: true }, icon('check', { size: 20 }), 'Créer la facture');
    const err = h('p', { class: 'error-text', role: 'alert' });
    const cancel = h('button', { class: 'alt', type: 'button' }, 'Annuler');

    session = new DictationSession({
      lang: 'fr-FR',
      onText: (fin, interim) => {
        transcript.replaceChildren(fin ? fin : '', interim ? h('span', { class: 'interim' }, ` ${interim}`) : '', !fin && !interim ? h('span', { class: 'interim' }, 'Je vous écoute…') : '');
      },
      onState: (s) => {
        live.classList.toggle('paused', s !== 'listening');
        live.replaceChildren(s === 'finalizing' ? spinner({ size: 18 }) : h('span', null, s === 'paused' ? '❚❚ Terminé' : s === 'error' ? '⚠ Interrompu' : '● En cours'));
        pauseBtn.replaceChildren(icon(s === 'listening' ? 'pause' : 'play', { size: 22 }), s === 'listening' ? 'Pause' : 'Reprendre');
        pauseBtn.disabled = s === 'finalizing';
        doneBtn.disabled = !session.ready; // jamais activé avec un résultat incomplet
      },
      onError: (code) => { err.textContent = ERR[code] || 'Erreur de reconnaissance vocale.'; if (code === 'not-allowed' || code === 'unsupported' || code === 'audio-capture') { session.cancel(); setTimeout(renderDictate, 100); toast(ERR[code], { type: 'error', duration: 6000 }); } },
    });

    pauseBtn.addEventListener('click', () => { if (session.state === 'listening') session.pause(); else if (session.state === 'paused' || session.state === 'error') { err.textContent = ''; session.resume(); } });
    doneBtn.addEventListener('click', () => { if (!session.ready) return; analyze(session.result()); });
    cancel.addEventListener('click', () => { session.cancel(); renderDictate(); });

    root.replaceChildren(
      h('header', { class: 'topbar' }, h('h1', null, 'Nouvelle facture'),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onClick: () => { session.cancel(); back('/home'); } }, icon('x'))),
      h('div', { class: 'dictate', style: { minHeight: 'auto', paddingTop: '24px' } },
        h('p', { class: 'example' }, 'Exemple : « Ibrahim, 20 sacs de ciment à 5 500 francs, 10 tôles à 4 000 francs. »'),
        live, transcript, err,
        h('div', { class: 'actions' }, pauseBtn, doneBtn), cancel));
    session.start();
  }

  function analyze(text) {
    const t = String(text || '').trim();
    if (!t) { toast('Je n’ai rien entendu. Réessayez en parlant près du micro.', { type: 'error' }); renderDictate(); return; }
    const r = parseDictation(t, { corrections: correctionMap(uid), products: getProducts() });
    source = 'voice';
    trackUsage('voice_dictation');
    dictatedNames = r.items.map((i) => i.heard || i.name);
    draft = { ...draftFromParse(r), note: '' };
    renderEditor({ heard: t, issues: r.issues, warnings: r.warnings, auto: true });
  }

  // ======================= ÉTAPE 2 : VÉRIFICATION / CORRECTION =======================
  const unitLabel = (i) => [i.qty != null ? String(i.qty).replace('.', ',') : null, i.unit && !String(i.name).toLowerCase().startsWith(String(i.unit).toLowerCase()) ? i.unit : null].filter(Boolean).join(' ');

  function renderEditor(info = null) {
    let assistant = null;
    const totalsBox = h('div', { class: 'totals-box', 'aria-live': 'polite', id: 'totals' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    const list = h('div', { id: 'items' });
    const log = h('div', { class: 'assistant-log', 'aria-live': 'polite' });
    const stateLine = h('span', { class: 'assistant-state' });
    const saveBtn = h('button', { class: 'btn upper', type: 'button', id: 'save' }, icon('check', { size: 22 }), editingId ? 'Enregistrer' : 'Créer la facture');
    const datalist = h('datalist', { id: 'known-products' }, ...getProducts().map((p) => h('option', { value: p.name })));

    const clientInput = h('input', { class: 'input', id: 'client', value: draft.client, maxlength: 120, placeholder: 'Nom du client', autocomplete: 'off', 'aria-required': 'true' });
    clientInput.addEventListener('input', () => { draft.client = clientInput.value; clientInput.classList.remove('invalid'); stopAssistant(); });
    const discountInput = h('input', { class: 'input', id: 'discount', inputmode: 'numeric', value: draft.discount || '', placeholder: '0' });
    const advanceInput = h('input', { class: 'input', id: 'advance', inputmode: 'numeric', value: draft.advance || '', placeholder: '0' });
    const balanceInput = h('input', { class: 'input', id: 'balance', readonly: 'readonly', 'aria-label': 'Montant restant à payer', tabindex: '-1' });
    discountInput.addEventListener('input', () => { draft.discount = toInt(discountInput.value); discountInput.value = draft.discount || ''; stopAssistant(); updateTotals(); });
    advanceInput.addEventListener('input', () => { draft.advance = toInt(advanceInput.value); advanceInput.value = draft.advance || ''; stopAssistant(); updateTotals(); });

    function updateTotals() {
      const t = draftTotals(draft);
      totalsBox.replaceChildren(
        h('div', { class: 'r' }, h('span', null, 'Sous-total'), h('span', null, formatCfa(t.subtotal))),
        t.discount ? h('div', { class: 'r' }, h('span', null, 'Remise'), h('span', null, `-${formatCfa(t.discount)}`)) : null,
        h('div', { class: 'r' }, h('strong', null, 'TOTAL'), h('span', { class: 'big', id: 'grand-total' }, formatCfa(t.total))),
        t.advance ? h('div', { class: 'r' }, h('span', null, 'Avance'), h('span', null, `-${formatCfa(t.advance)}`)) : null);
      balanceInput.value = formatCfa(t.balance);
      draft.items.forEach((it, i) => {
        const lt = list.querySelector(`[data-line="${i}"]`);
        if (lt) lt.textContent = isComplete(it) ? formatCfa(Math.round(Number(it.qty) * Number(it.unit_price))) : '—';
      });
    }

    /** Remet tout l'écran à jour après une correction (vocale ou manuelle). */
    function refresh() {
      clientInput.value = draft.client;
      discountInput.value = draft.discount || '';
      advanceInput.value = draft.advance || '';
      renderItems(); updateTotals();
    }

    function addLog(line, who) {
      log.append(h('p', { class: `log-${who}` }, line.show));
      log.scrollTop = log.scrollHeight;
    }

    // ---- assistant vocal ----
    function stopAssistant() { if (assistant) { assistant.stop(); assistant = null; } stopSpeaking(); stateLine.textContent = ''; micBtn.replaceChildren(icon('volume', { size: 22 }), 'Écouter et confirmer'); }
    const micBtn = h('button', { class: 'btn outline small', type: 'button', id: 'assistant-btn' }, icon('volume', { size: 22 }), 'Écouter et confirmer');
    async function startAssistant() {
      if (assistant) { stopAssistant(); return; }
      unlockAudio();
      if (!speechSupported() && !recognitionSupported()) { toast('La voix n’est pas disponible sur ce navigateur.', { type: 'error' }); return; }
      log.replaceChildren();
      micBtn.replaceChildren(icon('square', { size: 20 }), 'Arrêter');
      assistant = new VoiceAssistant({
        getDraft: () => draft, getProducts,
        onChange: (d) => { draft = { ...d, note: draft.note }; refresh(); },
        onLine: addLog,
        onState: (st) => { stateLine.textContent = st === 'speaking' ? '🔊 Je parle…' : st === 'listening' ? '🎤 Je vous écoute…' : ''; },
        say: (t) => say(t),
        listen: () => listenOnce({ lang: 'fr-FR' }),
      });
      const mine = assistant;
      const res = await mine.run();
      if (assistant !== mine) return;
      assistant = null;
      stopAssistant();
      if (res === 'confirmed') { trackUsage('voice_confirm'); save(); }
      else if (res === 'no_voice') toast('Je n’ai pas accès au micro. Corrigez avec les boutons.', { type: 'error' });
    }
    micBtn.addEventListener('click', startAssistant);

    // ---- « Corriger ma facture » : par la voix ou à la main ----
    async function startCorrection() {
      stopAssistant();
      unlockAudio();
      correctPanel.hidden = true;
      log.replaceChildren();
      micBtn.replaceChildren(icon('square', { size: 20 }), 'Arrêter');
      assistant = new VoiceAssistant({
        getDraft: () => draft, getProducts,
        onChange: (d, change) => { draft = { ...d, note: draft.note }; refresh(); if (change?.kind === 'blank') list.lastElementChild?.querySelector('input')?.focus(); },
        onLine: addLog,
        onState: (st) => { stateLine.textContent = st === 'speaking' ? '🔊 Je parle…' : st === 'listening' ? '🎤 Je vous écoute…' : ''; },
        say: (t) => say(t),
        listen: () => listenOnce({ lang: 'fr-FR' }),
      });
      const mine = assistant;
      const res = await mine.correct();
      if (assistant !== mine) return;
      assistant = null;
      stopAssistant();
      if (res === 'no_voice') toast('Je n’ai pas accès au micro. Corrigez à la main.', { type: 'error' });
    }
    function startManual() {
      stopAssistant();
      correctPanel.hidden = true;
      draft.items.forEach((i) => { i.editing = true; });
      renderItems();
      clientInput.focus();
      toast('Touchez un champ pour le modifier. Les montants se recalculent.', { duration: 4000 });
    }
    const voiceOk = recognitionSupported() && speechSupported();
    const correctPanel = h('div', { class: 'correct-panel', id: 'correct-panel', hidden: 'hidden' },
      voiceOk ? h('button', { class: 'btn small', type: 'button', id: 'correct-voice', onClick: startCorrection }, icon('mic', { size: 20 }), 'Corriger à la voix') : null,
      h('button', { class: `btn small${voiceOk ? ' outline' : ''}`, type: 'button', id: 'correct-manual', onClick: startManual }, icon('pencil', { size: 20 }), 'Corriger à la main'));
    const correctBtn = h('button', { class: 'btn outline', type: 'button', id: 'correct-btn', style: { margin: '0 0 12px' }, onClick: () => { correctPanel.hidden = !correctPanel.hidden; } }, icon('pencil', { size: 22 }), 'Corriger ma facture');

    // ---- cartes produit ----
    function applySpoken(i, heard) {
      const cmd = interpretCommand(heard, draft, { products: getProducts() });
      const target = ['set_price', 'set_qty', 'remove'].includes(cmd.type) ? { ...cmd, index: i } : cmd;
      const r = applyCommand(draft, target);
      if (!r.change) { toast('Je n’ai pas compris. Dites par exemple : « le prix est 6000 ».', { type: 'error' }); return; }
      draft = { ...r.draft, note: draft.note }; refresh();
    }
    async function correctByVoice(i) {
      stopAssistant();
      const it = draft.items[i];
      await say(`Que faut-il changer pour ${it.name || 'ce produit'} ?`);
      const res = await listenOnce({ lang: 'fr-FR' });
      if (res.text) applySpoken(i, res.text);
      else toast('Je n’ai rien entendu.', { type: 'error' });
    }

    // Retirer un produit : petite corbeille ; l'action est réversible (« Annuler » pendant 6 s), jamais définitive d'un seul appui.
    function removeItem(i) {
      stopAssistant();
      const [gone] = draft.items.splice(i, 1);
      renderItems(); updateTotals();
      toast('Produit retiré', { duration: 6000, action: { label: 'Annuler', onClick: () => { draft.items.splice(Math.min(i, draft.items.length), 0, gone); renderItems(); updateTotals(); } } });
    }

    function renderItems() {
      list.replaceChildren(...draft.items.map((it, i) => {
        const missing = { name: !String(it.name || '').trim(), qty: !(Number(it.qty) > 0), price: it.unit_price == null || !Number.isFinite(Number(it.unit_price)) };
        const card = h('div', { class: `item-card${missing.name || missing.qty || missing.price ? ' incomplete' : ''}`, 'data-card': i });
        const need = (txt) => h('span', { class: 'need' }, txt);
        if (it.editing) {
          const name = h('input', { class: 'input', value: it.name, list: 'known-products', placeholder: 'Produit (ex. sacs de ciment)', maxlength: 120, 'aria-label': `Produit ${i + 1}`, autocomplete: 'off' });
          const qty = h('input', { class: 'input', value: it.qty ?? '', inputmode: 'decimal', 'aria-label': `Quantité ${i + 1}`, placeholder: 'Qté' });
          const unit = h('input', { class: 'input', value: it.unit || '', maxlength: 12, 'aria-label': `Unité ${i + 1}`, placeholder: 'Unité' });
          const price = h('input', { class: 'input', value: it.unit_price ?? '', inputmode: 'numeric', 'aria-label': `Prix unitaire ${i + 1}`, placeholder: 'Prix (F)' });
          name.addEventListener('input', () => { it.name = name.value; updateTotals(); });
          name.addEventListener('change', () => {
            const k = findProduct(name.value, getProducts());
            if (k) { it.name = k.product.name; name.value = it.name; if (!it.unit && k.product.unit) { it.unit = k.product.unit; unit.value = it.unit; } it.suggested_prices = [...(k.product.prices || [])]; it.known = { id: k.product.id, via: k.via }; }
          });
          qty.addEventListener('input', () => { const v = qty.value.replace(/[^\d.,]/g, ''); qty.value = v; it.qty = v ? Number(v.replace(',', '.')) : null; stopAssistant(); updateTotals(); });
          unit.addEventListener('input', () => { it.unit = unit.value || null; });
          price.addEventListener('input', () => { const v = price.value.replace(/\D/g, ''); price.value = v; it.unit_price = v ? Number(v) : null; stopAssistant(); updateTotals(); });
          card.append(name, h('div', { class: 'row2' }, qty, unit, price),
            h('div', { class: 'card-actions' },
              h('button', { class: 'btn outline small', type: 'button', 'data-act': 'done', onClick: () => { it.editing = false; renderItems(); updateTotals(); } }, icon('check', { size: 18 }), 'OK'),
              dangerIcon({ name: 'trash', label: 'Retirer ce produit', dataAct: 'remove', onClick: () => removeItem(i) })));
        } else {
          card.append(
            h('div', { class: 'card-head' }, h('strong', { class: 'card-name' }, missing.name ? need('Produit à préciser') : it.name),
              h('strong', { 'data-line': i, class: 'card-amount' }, isComplete(it) ? formatCfa(Math.round(Number(it.qty) * Number(it.unit_price))) : '—')),
            h('div', { class: 'card-sub' },
              missing.qty ? need('Quantité à préciser') : h('span', null, `${unitLabel(it)}`.trim() || String(it.qty)),
              ' × ',
              missing.price ? need('Prix à préciser') : h('span', null, formatCfa(it.unit_price))),
            missing.price && it.suggested_prices?.length ? h('div', { class: 'chips' }, h('span', null, 'Dernier prix :'),
              ...it.suggested_prices.slice(0, 3).map((p) => h('button', { class: 'chip', type: 'button', 'data-act': 'suggest', onClick: () => { it.unit_price = p; refresh(); } }, formatCfa(p)))) : null,
            h('div', { class: 'card-actions' },
              h('button', { class: 'btn outline small', type: 'button', 'data-act': 'edit', onClick: () => { stopAssistant(); it.editing = true; renderItems(); list.querySelector(`[data-card="${i}"] input`)?.focus(); } }, icon('pencil', { size: 18 }), 'Modifier'),
              recognitionSupported() ? h('button', { class: 'btn outline small', type: 'button', 'data-act': 'voice', onClick: () => correctByVoice(i) }, icon('mic', { size: 18 }), 'Corriger') : null,
              dangerIcon({ name: 'trash', label: 'Retirer ce produit', dataAct: 'remove', onClick: () => removeItem(i) })));
        }
        return card;
      }));
    }

    saveBtn.addEventListener('click', save);

    async function save() {
      if (saving) return;
      stopAssistant();
      const items = cleanItems();
      const bad = validateDraft({ client_name: draft.client, items, discount: draft.discount, advance: draft.advance });
      if (bad) { err.textContent = bad; if (!draft.client.trim()) clientInput.classList.add('invalid'); err.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      err.textContent = '';
      saving = true; saveBtn.disabled = true; saveBtn.replaceChildren(h('span', { class: 'spinner' }));
      const body = { client_name: draft.client.trim(), items, discount: draft.discount, advance: draft.advance, note: String(draft.note || '').trim() || null };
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
        // Mémoire personnelle : produits, unités, prix, noms entendus puis corrigés (n'empêche jamais l'enregistrement)
        rememberFromInvoice(draft.items.filter((i) => String(i.name || '').trim()).map((i) => ({ name: i.name, unit: i.unit, unit_price: i.unit_price, heard: i.heard }))).catch(() => {});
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

    // Bandeau : ce que j'ai compris + ce qui manque, en mots simples
    const issueText = (x) => (x.code === 'client' ? 'Indiquez le nom du client.'
      : x.code === 'name' ? `Produit ${x.index + 1} : indiquez le nom.`
      : x.code === 'qty' ? `${draft.items[x.index]?.name || `Produit ${x.index + 1}`} : indiquez la quantité.`
      : `${draft.items[x.index]?.name || `Produit ${x.index + 1}`} : indiquez le prix.`);
    const heard = info?.heard ? h('div', { class: 'banner', id: 'heard' }, icon('mic', { size: 20 }),
      h('div', null, h('strong', null, 'J’ai compris : '), h('span', null, `« ${info.heard} »`),
        ...(info.issues || []).map((x) => h('div', { class: 'issue' }, `→ ${issueText(x)}`)),
        info.warnings?.includes('no_items') ? h('div', { class: 'issue' }, '→ Je n’ai pas compris les produits. Ajoutez-les ci-dessous.') : null)) : null;

    const assistantBox = !editingId && (speechSupported() || recognitionSupported())
      ? h('div', { class: 'assistant-box' }, h('div', { class: 'assistant-bar' }, micBtn, speedButton(), stateLine), log) : null;

    root.replaceChildren(
      h('header', { class: 'topbar' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Retour', onClick: async () => {
          stopAssistant();
          const dirty = draft.client || cleanItems().length;
          if (!dirty || await confirmSheet({ title: 'Abandonner cette facture ?', text: 'Les informations saisies seront perdues.', confirmLabel: 'Abandonner', danger: true })) back('/home');
        } }, icon('arrow-left')),
        h('h1', null, editingId ? 'Modifier la facture' : 'Vérifier la facture')),
      heard, assistantBox, correctBtn, correctPanel, datalist,
      h('div', { class: 'field' }, h('label', { for: 'client' }, 'Client'), clientInput),
      h('div', { class: 'label', style: { marginBottom: '8px' } }, 'Produits'),
      list,
      h('button', { class: 'btn outline small', type: 'button', id: 'add-item', style: { margin: '0 0 18px' }, onClick: () => { stopAssistant(); draft.items.push(emptyItem()); renderItems(); list.lastElementChild?.querySelector('input')?.focus(); } }, icon('plus', { size: 20 }), 'Ajouter un produit'),
      h('div', { class: 'two' },
        h('div', { class: 'field' }, h('label', { for: 'discount' }, 'Remise (F)'), discountInput),
        h('div', { class: 'field' }, h('label', { for: 'advance' }, 'Avance versée (F)'), advanceInput)),
      h('div', { class: 'field' }, h('label', { for: 'balance' }, 'Montant restant à payer'), balanceInput),
      totalsBox, err, saveBtn);
    // cartes : lignes dictées en lecture, lignes vides en saisie
    draft.items.forEach((i) => { if (i.editing === undefined) i.editing = false; });
    if (!draft.items.length && !editingId) draft.items.push(emptyItem());
    renderItems();
    updateTotals();
    if (!draft.client && !editingId && !info?.auto) clientInput.focus();
    if (info?.auto && assistantBox && recognitionSupported() && speechSupported()) setTimeout(() => { if (root.isConnected) startAssistant(); }, 300);
  }

  // ======================= DÉMARRAGE =======================
  if (editingId) {
    root.replaceChildren(h('div', { class: 'skeleton', style: { height: '300px' } }));
    try {
      const inv = await getInvoice(editingId);
      if (!inv) { navigate('/history', { replace: true }); return { el: root }; }
      draft = {
        client: inv.client_name,
        items: inv.items.map((i) => ({ name: i.name, qty: Number(i.qty), unit: i.unit || null, unit_price: Number(i.unit_price), heard: '', suggested_prices: [], editing: false })),
        discount: Number(inv.discount) || 0, advance: Number(inv.advance) || 0, note: inv.note || '',
      };
      renderEditor();
    } catch (e) {
      root.replaceChildren(h('div', { class: 'empty' }, h('p', null, e.network ? 'La modification nécessite une connexion Internet.' : messageFor(e)), h('button', { class: 'btn small', type: 'button', onClick: () => back('/history') }, 'Retour')));
    }
  } else renderDictate();

  return { el: root, destroy() { session?.cancel(); stopSpeaking(); } };
}
