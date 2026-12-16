// « Personnalisation » : l'administrateur modifie le design de FACTURA sans code.
// Brouillon → aperçu → publication (visible automatiquement chez tous les utilisateurs) ; anciens thèmes restaurables.
import { h } from '../core/dom.js';
import { messageFor } from '../core/errors.js';
import { toast } from '../core/toast.js';
import * as api from '../services/api.js';
import { applyConfig, setPreview, getPreview, refreshTheme } from '../services/theme.js';
import { confirmSheet } from '../ui/components.js';
import { adminShell, errorBox } from '../ui/admin-shell.js';
import { formatDateTime } from '../core/format.js';

const COLORS = [
  ['Général', [['primary', 'Couleur principale'], ['page_bg', 'Fond des pages'], ['text', 'Texte'], ['text_muted', 'Texte secondaire'], ['card_bg', 'Fond des cartes']]],
  ['Boutons et navigation', [['button_bg', 'Boutons'], ['button_text', 'Texte des boutons'], ['nav_bg', 'Fond de la navigation'], ['nav_active', 'Onglet actif']]],
  ['Conversation', [['chat_bg_color', 'Fond du chat (couleur)'], ['bubble_mine', 'Bulle envoyée'], ['bubble_mine_text', 'Texte bulle envoyée'], ['bubble_other', 'Bulle reçue'], ['bubble_other_text', 'Texte bulle reçue'], ['input_bg', 'Champ de saisie'], ['input_border', 'Bordure du champ'], ['voice_bg', 'Message vocal (fond)'], ['voice_wave', 'Message vocal (onde)']]],
];
const RADII = [['radius_card', 'Arrondi des cartes'], ['radius_button', 'Arrondi des boutons'], ['radius_input', 'Arrondi des champs'], ['radius_bubble', 'Arrondi des bulles']];
const CHOICES = [
  ['card_style', 'Style des cartes', [['flat', 'Plat'], ['outlined', 'Contour'], ['shadow', 'Ombre']]],
  ['button_style', 'Style des boutons', [['solid', 'Plein'], ['soft', 'Doux'], ['outline', 'Contour']]],
  ['voice_style', 'Message vocal', [['bars', 'Barres'], ['line', 'Ligne'], ['pill', 'Pilule']]],
];
const TEXTS = [['home_title', 'Titre d’accueil (utilisez {prenom})'], ['home_subtitle', 'Sous-titre d’accueil'], ['welcome_text', 'Texte de bienvenue (connexion)']];

/** Réduit l'image côté navigateur : légère pour les téléphones modestes et les connexions lentes (< 1 Mo). */
export async function optimizeImage(file, maxSide, quality = 0.8) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  for (const [type, ext] of [['image/webp', 'webp'], ['image/jpeg', 'jpg']]) {
    let q = quality;
    for (let i = 0; i < 5; i += 1) {
      const blob = await new Promise((r) => c.toBlob(r, type, q));
      if (blob && blob.type === type && blob.size <= 900 * 1024) return { blob, ext };
      q -= 0.15;
    }
  }
  throw new Error('Image trop lourde : choisissez une image plus petite.');
}

function previewMock() {
  const mock = h('div', { class: 'theme-preview', id: 'theme-preview', 'aria-label': 'Aperçu en direct' },
    h('div', { class: 'logo small' }, 'FACTURA'),
    h('p', { class: 'pv-title' }, 'Bonjour Awa 👋'),
    h('button', { class: 'btn', type: 'button', tabindex: '-1' }, 'Nouvelle facture'),
    h('div', { class: 'item-card' }, h('strong', null, 'Ciment · 20 sacs'), h('div', null, '130 000 F CFA')),
    h('div', { class: 'chat pv-chat' },
      h('div', { class: 'msgs' },
        h('div', { class: 'bubble' }, 'Bonjour, la facture est prête ?'),
        h('div', { class: 'bubble me' }, 'Oui, je vous l’envoie.'),
        h('div', { class: 'bubble me voice-msg' }, h('div', { class: 'wave' }, h('i'), h('i'), h('i')), ' 0:08')),
      h('div', { class: 'composer' }, h('input', { class: 'input', placeholder: 'Écrire un message', tabindex: '-1', readonly: true }))));
  return mock;
}

export default async function adminDesign() {
  const root = h('div', { id: 'design-root' }, h('p', { class: 'hint' }, 'Chargement…'));
  const el = adminShell('design', root);
  let themes = []; let draftId = null; let name = 'Mon thème'; let cfg = {}; let baseline = '{}';
  const mock = previewMock();
  const banner = h('p', { class: 'hint', id: 'design-state' });
  const live = () => { applyConfig(cfg, mock); };
  const set = (k, v) => { if (v === '' || v === null || v === undefined) delete cfg[k]; else cfg[k] = v; live(); dirty(); };
  const dirty = () => { banner.textContent = JSON.stringify(cfg) === baseline ? '' : 'Modifications non enregistrées.'; };

  const colorField = ([k, label]) => {
    const inp = h('input', { type: 'color', id: `c-${k}`, value: cfg[k] || '#ffffff', 'aria-label': label });
    const used = h('input', { type: 'checkbox', id: `u-${k}`, checked: !!cfg[k], 'aria-label': `Personnaliser : ${label}` });
    inp.addEventListener('input', () => { used.checked = true; set(k, inp.value.toLowerCase()); });
    used.addEventListener('change', () => set(k, used.checked ? inp.value.toLowerCase() : null));
    return h('label', { class: 'field-row' }, used, h('span', null, label), inp);
  };
  const rangeField = (k, label, lo, hi, dflt) => {
    const out = h('output', null, cfg[k] ?? 'défaut');
    const inp = h('input', { type: 'range', id: `r-${k}`, min: String(lo), max: String(hi), value: String(cfg[k] ?? dflt), 'aria-label': label });
    inp.addEventListener('input', () => { out.textContent = inp.value; set(k, Number(inp.value)); });
    return h('label', { class: 'field-row' }, h('span', null, label), inp, out);
  };
  function pickImage(key, label, maxSide) {
    const status = h('span', { class: 'sub', id: `img-${key}-state` }, cfg[key] ? 'Image définie' : 'Aucune image');
    const file = h('input', { type: 'file', accept: 'image/*', id: `f-${key}`, 'aria-label': label });
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      status.textContent = 'Optimisation…';
      try {
        const { blob, ext } = await optimizeImage(file.files[0], maxSide);
        status.textContent = `Envoi (${Math.round(blob.size / 1024)} Ko)…`;
        const path = await api.uploadThemeImage(blob, ext);
        set(key, path); status.textContent = `Image importée (${Math.round(blob.size / 1024)} Ko)`;
      } catch (e) { status.textContent = ''; toast(e.message && !e.status ? e.message : messageFor(e), { type: 'error' }); }
    });
    const clear = h('button', { class: 'btn ghost small', type: 'button', onClick: () => { set(key, null); status.textContent = 'Aucune image'; } }, 'Retirer');
    return h('div', { class: 'field-row col' }, h('span', null, label), file, status, clear);
  }

  function form() {
    const nameIn = h('input', { class: 'input', id: 'theme-name', value: name, maxlength: '60', 'aria-label': 'Nom du thème' });
    nameIn.addEventListener('input', () => { name = nameIn.value; });
    const panels = [
      h('section', { class: 'admin-group' }, h('h2', { class: 'section-title' }, 'Thème'), nameIn),
      h('section', { class: 'admin-group' }, h('h2', { class: 'section-title' }, 'Images'),
        pickImage('chat_bg_image', 'Image de fond du chat (depuis votre téléphone)', 1280), rangeField('chat_bg_opacity', 'Transparence de l’image (opacité %)', 0, 100, 100), pickImage('logo', 'Logo', 512)),
      ...COLORS.map(([t, fs]) => h('section', { class: 'admin-group' }, h('h2', { class: 'section-title' }, t), ...fs.map(colorField))),
      h('section', { class: 'admin-group' }, h('h2', { class: 'section-title' }, 'Formes'), ...RADII.map(([k, l]) => rangeField(k, l, 0, 40, 18)),
        ...CHOICES.map(([k, l, opts]) => { const s = h('select', { class: 'select', id: `s-${k}`, 'aria-label': l }, h('option', { value: '' }, 'Par défaut'), ...opts.map(([v, t]) => h('option', { value: v, selected: cfg[k] === v }, t))); s.addEventListener('change', () => set(k, s.value)); return h('label', { class: 'field-row' }, h('span', null, l), s); })),
      h('section', { class: 'admin-group' }, h('h2', { class: 'section-title' }, 'Textes'), ...TEXTS.map(([k, l]) => { const i = h('input', { class: 'input', id: `t-${k}`, value: cfg[k] || '', maxlength: '120', placeholder: l, 'aria-label': l }); i.addEventListener('input', () => set(k, i.value.trim())); return h('label', { class: 'field-row col' }, h('span', null, l), i); })),
    ];
    return panels;
  }

  const saveDraft = async () => {
    try { draftId = await api.adminThemeSave(draftId, name, cfg); baseline = JSON.stringify(cfg); dirty(); toast('Brouillon enregistré', { type: 'success' }); await loadList(); } catch (e) { toast(messageFor(e), { type: 'error' }); throw e; }
  };
  const actions = h('div', { class: 'stack design-actions' },
    h('button', { class: 'btn outline', id: 'btn-save', type: 'button', onClick: () => saveDraft().catch(() => {}) }, 'Enregistrer le brouillon'),
    h('button', { class: 'btn outline', id: 'btn-preview', type: 'button', onClick: () => { setPreview({ ...cfg }); toast('Aperçu actif sur toute l’application (visible par vous seul)', { type: 'success' }); document.getElementById('preview-bar')?.remove(); const bar = h('div', { class: 'preview-bar', id: 'preview-bar' }, 'Aperçu non publié ', h('button', { class: 'btn small', type: 'button', id: 'btn-exit-preview', onClick: () => { setPreview(null); bar.remove(); } }, 'Quitter l’aperçu')); document.body.append(bar); } }, 'Prévisualiser dans l’application'),
    h('button', { class: 'btn', id: 'btn-publish', type: 'button', onClick: async () => {
      if (!await confirmSheet({ title: 'Publier ce thème ?', text: 'Tous les utilisateurs verront ce design automatiquement. L’ancien thème est conservé et restaurable.', confirmLabel: 'Publier' })) return;
      try { await saveDraft(); await api.adminThemePublish(draftId); setPreview(null); document.getElementById('preview-bar')?.remove(); await refreshTheme(); toast('Thème publié', { type: 'success' }); await loadList(); } catch (e) { toast(messageFor(e), { type: 'error' }); }
    } }, 'Publier'),
    h('button', { class: 'btn ghost', id: 'btn-cancel', type: 'button', onClick: () => { cfg = JSON.parse(baseline); mountForm(); toast('Modifications annulées'); } }, 'Annuler les modifications'));

  const listBox = h('div', { id: 'theme-list' });
  async function loadList() {
    themes = await api.adminThemeList();
    const rows = themes.filter((t) => t.status !== 'draft' || t.id !== draftId);
    listBox.replaceChildren(h('h2', { class: 'section-title' }, 'Thèmes enregistrés'), rows.length ? h('ul', { class: 'user-rows' }, ...rows.map((t) => h('li', { class: 'user-row', dataset: { theme: t.name, status: t.status } },
      h('div', null, h('strong', null, t.name), h('div', { class: 'sub' }, `${{ draft: 'Brouillon', published: 'Publié', archived: 'Ancien thème' }[t.status]} · ${formatDateTime(new Date(t.updated_at))}`)),
      h('div', { class: 'row-gap' },
        h('button', { class: 'btn small outline', type: 'button', dataset: { act: 'edit' }, onClick: () => { draftId = t.status === 'draft' ? t.id : null; name = t.status === 'draft' ? t.name : `${t.name} (copie)`; cfg = { ...t.config }; baseline = t.status === 'draft' ? JSON.stringify(cfg) : '{}'; mountForm(); dirty(); } }, 'Modifier'),
        t.status === 'archived' ? h('button', { class: 'btn small', type: 'button', dataset: { act: 'restore' }, onClick: async () => {
          if (!await confirmSheet({ title: 'Restaurer ce thème ?', text: 'Il remplacera le thème publié pour tous les utilisateurs.', confirmLabel: 'Restaurer' })) return;
          try { await api.adminThemePublish(t.id); await refreshTheme(); toast('Ancien thème restauré', { type: 'success' }); await loadList(); } catch (e) { toast(messageFor(e), { type: 'error' }); }
        } }, 'Restaurer') : null,
        t.status === 'draft' ? h('button', { class: 'btn small ghost', type: 'button', onClick: async () => { try { await api.adminThemeDeleteDraft(t.id); await loadList(); } catch (e) { toast(messageFor(e), { type: 'error' }); } } }, 'Supprimer') : null))))
      : h('p', { class: 'hint' }, 'Aucun autre thème.'),
    themes.some((t) => t.status === 'published') ? h('button', { class: 'btn ghost', id: 'btn-reset', type: 'button', onClick: async () => {
      if (!await confirmSheet({ title: 'Revenir au design d’origine ?', text: 'Le thème publié est retiré ; il reste restaurable.', confirmLabel: 'Revenir à l’origine', danger: true })) return;
      try { await api.adminThemeUnpublish(); await refreshTheme(); toast('Design d’origine rétabli', { type: 'success' }); await loadList(); } catch (e) { toast(messageFor(e), { type: 'error' }); }
    } }, 'Retour au design d’origine') : null);
  }

  const formBox = h('div', { class: 'design-form' });
  function mountForm() { formBox.replaceChildren(...form()); live(); }
  try {
    await loadList();
    const pub = themes.find((t) => t.status === 'published');
    if (pub) { cfg = { ...pub.config }; name = `${pub.name} (modifs)`; }
    const p = getPreview(); if (p) cfg = { ...p };
    baseline = '{}'; if (pub && !p) baseline = JSON.stringify(cfg);
    mountForm();
    root.replaceChildren(h('div', { class: 'design-grid' }, h('div', null, banner, actions, formBox, listBox), h('aside', { class: 'design-aside' }, h('h2', { class: 'section-title' }, 'Aperçu en direct'), mock)));
  } catch (e) { root.replaceChildren(errorBox(e)); }
  return { el, destroy() {} };
}
