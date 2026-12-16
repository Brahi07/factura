// Conversation : texte, messages vocaux, factures (avec lecture vocale pour le destinataire).
import { h, uuid } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { store } from '../core/store.js';
import { toast } from '../core/toast.js';
import { messageFor } from '../core/errors.js';
import { formatClock, formatDayLabel, formatDuration, formatCfa, formatDate, invoiceNumber } from '../core/format.js';
import { avatar, openSheet, confirmSheet } from '../ui/components.js';
import { invoiceCard } from '../ui/invoice-card.js';
import { listenControls, stopAllReaders } from '../ui/listen-controls.js';
import { say, stopSpeaking, unlockAudio, speechSupported } from '../voice/speak.js';
import { getSpeed, onVoicePrefChange } from '../voice/prefs.js';
import { spinner } from '../ui/spinner.js';
import { VoiceRecorder, recordingSupported } from '../voice/recorder.js';
import * as api from '../services/api.js';

const POLL_MS = 4000;
let currentAudio = null;

export default async function chat({ params, navigate }) {
  const convId = params.id;
  const me = store.get('session').user.id;
  const nodes = new Map(); // id (ou « c:client_id » si optimiste) -> { el, tick, row }
  let info = null;
  let newestMs = 0;
  let oldestIso = null;
  let lastDay = '';
  let pollTimer = null;
  let destroyed = false;
  let recorder = null;

  const msgsEl = h('div', { class: 'msgs', role: 'log', 'aria-live': 'polite' });
  const composerSlot = h('div');
  const nameEl = h('strong', null, '…');
  const avatarSlot = h('div');
  const olderBtn = h('button', { class: 'more-hint', type: 'button', hidden: true }, 'Messages plus anciens');

  // ---------- Construction des bulles ----------
  const tickText = (row) => (row.read_at ? '✓✓' : '✓');

  function voiceNode(row, mine) {
    const fill = h('i');
    const btn = h('button', { class: 'pbtn', type: 'button', 'aria-label': 'Écouter le message vocal' }, icon('play', { size: 22 }));
    const dur = h('span', null, formatDuration(row.voice_seconds));
    let audio = null;
    btn.addEventListener('click', async () => {
      try {
        if (audio && !audio.paused) { audio.pause(); return; }
        if (!audio) {
          btn.disabled = true;
          btn.replaceChildren(spinner({ size: 22 }));
          const url = await api.voiceUrl(row.voice_path);
          audio = new Audio(url);
          audio.preservesPitch = true; audio.mozPreservesPitch = true; audio.webkitPreservesPitch = true;
          audio.defaultPlaybackRate = getSpeed(); audio.playbackRate = getSpeed();
          const offPref = onVoicePrefChange(({ rate }) => { if (audio) audio.playbackRate = rate; });
          audio.addEventListener('ended', offPref, { once: true });
          audio.addEventListener('timeupdate', () => { fill.style.width = `${(audio.currentTime / (audio.duration || row.voice_seconds)) * 100}%`; dur.textContent = formatDuration(audio.currentTime); });
          audio.addEventListener('play', () => btn.replaceChildren(audio.readyState >= 3 ? icon('pause', { size: 22 }) : spinner({ size: 22 })));
          audio.addEventListener('playing', () => btn.replaceChildren(icon('pause', { size: 22 })));
          audio.addEventListener('waiting', () => btn.replaceChildren(spinner({ size: 22 })));
          audio.addEventListener('stalled', () => { if (!audio.paused) btn.replaceChildren(spinner({ size: 22 })); });
          audio.addEventListener('pause', () => btn.replaceChildren(icon('play', { size: 22 })));
          audio.addEventListener('ended', () => { fill.style.width = '0'; dur.textContent = formatDuration(row.voice_seconds); btn.replaceChildren(icon('play', { size: 22 })); });
          btn.disabled = false;
        }
        if (currentAudio && currentAudio !== audio) currentAudio.pause();
        currentAudio = audio;
        audio.playbackRate = getSpeed();
        await audio.play();
      } catch (e) { btn.disabled = false; btn.replaceChildren(icon('play', { size: 22 })); toast(e.network ? messageFor(e) : 'Lecture du message vocal impossible.', { type: 'error' }); }
    });
    return h('div', { class: 'voice-msg' }, btn, h('div', { class: 'wave', 'aria-hidden': 'true' }, fill), dur);
  }

  function buildNode(row) {
    const mine = row.sender_id === me;
    const tick = h('span', { 'aria-label': row.read_at ? 'lu' : 'envoyé' }, mine ? tickText(row) : '');
    let body;
    let cls = `bubble ${mine ? 'me' : 'them'}`;
    if (row.kind === 'text') {
      body = h('div', null, row.body);
      if (!mine && speechSupported()) {
        const lb = h('button', { class: 'msg-listen', type: 'button', 'aria-label': 'Écouter ce message' }, icon('volume', { size: 18 }));
        let on = false;
        lb.addEventListener('click', () => { if (on) { stopSpeaking(); on = false; return; } unlockAudio(); on = true; say(row.body).then(() => { on = false; }); });
        body = h('div', null, row.body, lb);
      }
    }
    else if (row.kind === 'voice') body = voiceNode(row, mine);
    else {
      cls += ' inv';
      const snap = row.invoice_snapshot || {};
      body = h('div', null,
        invoiceCard(snap, { compact: true }),
        h('div', { class: 'cap' }, h('small', null, `Facture ${snap.number ? invoiceNumber(snap.number) : ''}`), h('strong', null, `${snap.client_name || ''} — ${formatCfa(snap.total)}`)),
        listenControls(() => snap, { perspective: mine ? 'own' : 'received' }));
    }
    const el = h('div', { class: cls }, body, h('div', { class: 'time' }, formatClock(row.created_at), tick));
    return { el, tick, row };
  }

  function nearBottom() { return msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 140; }
  function toBottom() { msgsEl.scrollTop = msgsEl.scrollHeight; }

  function appendRow(row, key = row.id) {
    const day = new Date(row.created_at).toDateString();
    if (day !== lastDay) { lastDay = day; msgsEl.append(h('div', { class: 'day' }, formatDayLabel(row.created_at))); }
    const n = buildNode(row);
    nodes.set(key, n);
    msgsEl.append(n.el);
    return n;
  }

  function rebuildAll(rowsAsc) {
    nodes.clear(); lastDay = '';
    msgsEl.replaceChildren(olderBtn);
    rowsAsc.forEach((r) => appendRow(r));
  }

  const ms = (iso) => new Date(iso).getTime();

  function ingest(rowsAsc, { markRead = true } = {}) {
    const stick = nearBottom();
    let added = false; let incoming = false;
    for (const r of rowsAsc) {
      newestMs = Math.max(newestMs, ms(r.created_at));
      const known = nodes.get(r.id);
      if (known) {
        if (known.row.read_at !== r.read_at) { known.row.read_at = r.read_at; if (r.sender_id === me) { known.tick.textContent = tickText(r); known.tick.setAttribute('aria-label', r.read_at ? 'lu' : 'envoyé'); } }
        continue;
      }
      const opt = r.client_id && nodes.get(`c:${r.client_id}`);
      if (opt) { nodes.delete(`c:${r.client_id}`); nodes.set(r.id, { ...opt, row: r }); opt.tick.textContent = tickText(r); continue; }
      appendRow(r);
      added = true;
      if (r.sender_id !== me) incoming = true;
    }
    if (added && (stick || !rowsAsc.some((r) => r.sender_id !== me))) toBottom();
    if (incoming && markRead && document.visibilityState === 'visible') api.markRead(convId).then(refreshUnread).catch(() => {});
  }

  async function refreshUnread() {
    try { const rows = await api.myConversations(); store.set('unread', rows.reduce((n, r) => n + Number(r.unread || 0), 0)); } catch { /* ignore */ }
  }

  // ---------- Chargement et rafraîchissement ----------
  async function loadInitial() {
    try {
      const rows = (await api.listMessages(convId, { limit: 40 })).reverse();
      if (rows.length) { oldestIso = rows[0].created_at; olderBtn.hidden = rows.length < 40; }
      rebuildAll(rows);
      rows.forEach((r) => { newestMs = Math.max(newestMs, ms(r.created_at)); });
      toBottom();
      if (rows.some((r) => r.sender_id !== me && !r.read_at)) api.markRead(convId).then(refreshUnread).catch(() => {});
    } catch (e) { msgsEl.replaceChildren(h('div', { class: 'chat-note' }, messageFor(e))); }
  }

  olderBtn.addEventListener('click', async () => {
    try {
      const older = (await api.listMessages(convId, { before: oldestIso, limit: 40 })).reverse();
      if (!older.length) { olderBtn.hidden = true; return; }
      oldestIso = older[0].created_at; olderBtn.hidden = older.length < 40;
      const current = [...nodes.values()].filter((n) => !String([...nodes.entries()].find(([, v]) => v === n)?.[0]).startsWith('c:')).map((n) => n.row);
      const prevHeight = msgsEl.scrollHeight;
      rebuildAll([...older, ...current]);
      msgsEl.scrollTop = msgsEl.scrollHeight - prevHeight;
    } catch (e) { toast(messageFor(e), { type: 'error' }); }
  });

  async function poll() {
    if (destroyed || document.visibilityState !== 'visible' || !navigator.onLine) return;
    try {
      const after = new Date(Math.max(0, newestMs - 120000)).toISOString();
      const rows = (await api.listMessages(convId, { after, limit: 50 })).reverse();
      ingest(rows);
    } catch { /* réessaiera */ }
  }

  // ---------- Envoi ----------
  async function sendText(text) {
    const clientId = uuid();
    const row = { id: `c:${clientId}`, sender_id: me, kind: 'text', body: text, created_at: new Date().toISOString(), read_at: null, client_id: clientId };
    const n = appendRow(row, `c:${clientId}`);
    n.tick.textContent = '🕓'; toBottom();
    try {
      const saved = await api.sendMessage({ conversation_id: convId, sender_id: me, kind: 'text', body: text, client_id: clientId });
      if (saved) ingest([saved], { markRead: false });
      else await poll();
    } catch (e) {
      n.el.remove(); nodes.delete(`c:${clientId}`);
      toast(messageFor(e), { type: 'error' });
      return false;
    }
    return true;
  }

  async function sendInvoiceFromPicker() {
    let rows = [];
    try { rows = await api.listInvoices({ limit: 20 }); } catch (e) { toast(messageFor(e), { type: 'error' }); return; }
    const sheet = openSheet(h('div', null,
      h('h2', null, 'Envoyer une facture'),
      rows.length ? h('div', null, ...rows.map((r) => h('button', {
        class: 'option', type: 'button',
        onClick: async () => {
          sheet.close();
          try {
            const saved = await api.sendMessage({ conversation_id: convId, sender_id: me, kind: 'invoice', invoice_id: r.id, client_id: uuid() });
            if (saved) { ingest([saved], { markRead: false }); toBottom(); }
          } catch (e) { toast(messageFor(e), { type: 'error' }); }
        },
      }, h('span', { class: 'ic' }, icon('file', { size: 22 })), h('span', null, `${invoiceNumber(r.number)} · ${r.client_name}`, h('small', null, `${formatDate(r.issued_on)} · ${formatCfa(r.total)}`)))))
        : h('p', { class: 'hint' }, 'Vous n’avez pas encore de facture à envoyer.')));
  }

  // ---------- Composer ----------
  function renderComposer() {
    if (info?.blocked) {
      composerSlot.replaceChildren(h('div', { class: 'composer', style: { justifyContent: 'center', gap: '12px', alignItems: 'center' } },
        h('span', { class: 'hint' }, 'Vous avez bloqué ce contact.'),
        h('button', { class: 'btn small outline', type: 'button', onClick: async () => { await api.setBlocked(info.other_id, false); info.blocked = false; renderComposer(); } }, 'Débloquer')));
      return;
    }
    const input = h('textarea', { class: 'input', rows: 1, placeholder: 'Écrivez un message…', 'aria-label': 'Message', maxlength: 4000, style: { minHeight: '52px', padding: '14px 18px', resize: 'none', maxHeight: '140px' } });
    const invBtn = h('button', { class: 'cbtn', type: 'button', 'aria-label': 'Envoyer une facture', onClick: sendInvoiceFromPicker }, icon('file', { size: 24 }));
    const mic = h('button', { class: 'cbtn primary', type: 'button', 'aria-label': 'Enregistrer un message vocal' }, icon('mic', { size: 24 }));
    const send = h('button', { class: 'cbtn primary', type: 'button', 'aria-label': 'Envoyer', hidden: true }, icon('send', { size: 24 }));

    const sync = () => {
      const has = input.value.trim().length > 0;
      send.hidden = !has; mic.hidden = has || !recordingSupported();
      input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
    };
    input.addEventListener('input', sync);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(min-width: 700px)').matches) { e.preventDefault(); doSend(); } });
    async function doSend() {
      const text = input.value.trim(); if (!text) return;
      input.value = ''; sync();
      if (!(await sendText(text))) { input.value = text; sync(); }
    }
    send.addEventListener('click', doSend);
    mic.addEventListener('click', startRecording);
    composerSlot.replaceChildren(h('div', { class: 'composer' }, invBtn, input, send, mic));
    sync();
  }

  async function startRecording() {
    recorder = new VoiceRecorder({ onTick: (s) => { timeEl.textContent = formatDuration(s); } });
    const timeEl = h('span', null, '0:00');
    try { await recorder.start(); } catch (e) { toast('Micro indisponible : autorisez-le dans les réglages du navigateur.', { type: 'error', duration: 5000 }); recorder = null; return; }
    const cancel = h('button', { class: 'cbtn', type: 'button', 'aria-label': 'Annuler l’enregistrement', onClick: () => { recorder.cancel(); recorder = null; renderComposer(); } }, icon('trash', { size: 24 }));
    const done = h('button', { class: 'cbtn primary', type: 'button', 'aria-label': 'Envoyer le message vocal' }, icon('send', { size: 24 }));
    done.addEventListener('click', async () => {
      done.disabled = true;
      try {
        const { blob, seconds, type } = await recorder.stop();
        recorder = null;
        renderComposer();
        if (seconds < 1 || blob.size < 500) { toast('Enregistrement trop court.', { type: 'error' }); return; }
        const path = await api.uploadVoice(convId, blob, type);
        const saved = await api.sendMessage({ conversation_id: convId, sender_id: me, kind: 'voice', voice_path: path, voice_seconds: Math.min(180, seconds), client_id: uuid() });
        if (saved) { ingest([saved], { markRead: false }); toBottom(); }
      } catch (e) { toast(messageFor(e), { type: 'error' }); renderComposer(); }
    });
    composerSlot.replaceChildren(h('div', { class: 'composer' }, cancel, h('div', { class: 'rec-bar' }, h('i'), 'Enregistrement…', timeEl), done));
  }

  // ---------- Menu ----------
  function openMenu() {
    const sheet = openSheet(h('div', null,
      h('h2', null, info?.other_name || 'Contact'),
      h('button', {
        class: 'option', type: 'button',
        onClick: async () => {
          sheet.close();
          const blocked = !!info?.blocked;
          if (!blocked && !(await confirmSheet({ title: `Bloquer ${info.other_name} ?`, text: 'Vous ne recevrez plus ses messages et il ne pourra plus vous retrouver.', confirmLabel: 'Bloquer', danger: true }))) return;
          try { await api.setBlocked(info.other_id, !blocked); info.blocked = !blocked; renderComposer(); toast(blocked ? 'Contact débloqué.' : 'Contact bloqué.', { type: 'success' }); }
          catch (e) { toast(messageFor(e), { type: 'error' }); }
        },
      }, h('span', { class: 'ic' }, icon('ban', { size: 22 })), h('span', null, info?.blocked ? 'Débloquer ce contact' : 'Bloquer ce contact'))));
  }

  // ---------- Démarrage ----------
  const el = h('div', { class: 'chat' },
    h('header', { class: 'chat-head' },
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Retour', onClick: () => navigate('/messages') }, icon('arrow-left')),
      avatarSlot,
      h('div', { class: 'who' }, nameEl, h('span', null, 'Factura Messages')),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Options', onClick: openMenu }, icon('more'))),
    msgsEl, composerSlot);

  msgsEl.append(olderBtn);
  msgsEl.append(h('div', { class: 'chat-note' }, 'Chargement…'));
  try {
    info = await api.conversationInfo(convId);
    if (!info) { navigate('/messages', { replace: true }); return { el }; }
    nameEl.textContent = info.other_name;
    avatarSlot.replaceChildren(avatar(info.other_name, info.other_avatar, 'sm'));
  } catch (e) { nameEl.textContent = 'Conversation'; if (!e.network) toast(messageFor(e), { type: 'error' }); }
  renderComposer();
  await loadInitial();
  pollTimer = setInterval(poll, POLL_MS);
  const onVis = () => { if (document.visibilityState === 'visible') poll(); };
  document.addEventListener('visibilitychange', onVis);

  return {
    el,
    destroy() {
      destroyed = true; clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVis);
      recorder?.cancel(); stopAllReaders();
      if (currentAudio) { currentAudio.pause(); currentAudio = null; }
    },
  };
}
