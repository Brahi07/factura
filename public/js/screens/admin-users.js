// Gestion des utilisateurs : recherche, statistiques d'usage (compteurs), suspension / réactivation confirmées et journalisées.
// Aucun contenu privé (messages, factures, mots de passe) n'est jamais affiché ici.
import { h } from '../core/dom.js';
import { formatDateTime } from '../core/format.js';
import { messageFor } from '../core/errors.js';
import { toast } from '../core/toast.js';
import * as api from '../services/api.js';
import { openSheet } from '../ui/components.js';
import { adminShell, errorBox } from '../ui/admin-shell.js';

function reasonSheet(u) {
  return new Promise((resolve) => {
    let done = false;
    const reason = h('input', { class: 'input', id: 'suspend-reason', placeholder: 'Motif (obligatoire)', maxlength: '200' });
    const ok = h('button', { class: 'btn danger', type: 'button', id: 'suspend-confirm' }, 'Confirmer la suspension');
    const sheet = openSheet(h('div', null, h('h2', null, `Suspendre ${u.display_name || u.email} ?`), h('p', { class: 'hint' }, 'L’utilisateur ne pourra plus créer de factures ni envoyer de messages. Ses données sont conservées. Cette action sera inscrite au journal.'), reason,
      h('div', { class: 'stack' }, ok, h('button', { class: 'btn ghost', type: 'button', onClick: () => { sheet.close(); } }, 'Annuler'))), { onClose: () => { if (!done) { done = true; resolve(null); } } });
    ok.addEventListener('click', () => { if (!reason.value.trim()) { reason.focus(); return; } done = true; resolve(reason.value.trim()); sheet.close(); });
  });
}

export default async function adminUsers() {
  const list = h('div', { id: 'user-list' });
  const q = h('input', { class: 'input', id: 'user-search', type: 'search', placeholder: 'Rechercher par nom ou e-mail', 'aria-label': 'Rechercher' });
  let timer;
  async function load() {
    try {
      const rows = await api.adminUsers(q.value, 50, 0);
      list.replaceChildren(rows.length ? h('ul', { class: 'user-rows' }, ...rows.map((u) => h('li', { class: 'user-row', dataset: { email: u.email } },
        h('div', null, h('strong', null, u.display_name || '—'), h('div', { class: 'sub' }, u.email),
          h('div', { class: 'sub' }, `Inscrit le ${formatDateTime(new Date(u.created_at))} · ${u.invoices ?? 0} factures (${u.voice_invoices ?? 0} à la voix) · ${u.last_active ? `dernière activité ${formatDateTime(new Date(u.last_active))}` : 'aucune activité suivie'}`),
          h('span', { class: `pill ${u.suspended_at ? 'bad' : 'ok'}` }, u.suspended_at ? 'Suspendu' : 'Actif'), u.is_admin ? h('span', { class: 'pill' }, 'Administrateur') : null),
        u.is_admin ? null : h('button', { class: `btn small ${u.suspended_at ? '' : 'danger'}`, type: 'button', dataset: { act: u.suspended_at ? 'react' : 'susp' }, onClick: async () => {
          try {
            if (u.suspended_at) { await api.adminSetSuspended(u.id, false, null); toast('Compte réactivé', { type: 'success' }); } else {
              const r = await reasonSheet(u); if (!r) return;
              await api.adminSetSuspended(u.id, true, r); toast('Compte suspendu', { type: 'success' });
            }
            load();
          } catch (e) { toast(messageFor(e), { type: 'error' }); }
        } }, u.suspended_at ? 'Réactiver' : 'Suspendre')))) : h('p', { class: 'hint' }, 'Aucun utilisateur trouvé.'));
    } catch (e) { list.replaceChildren(errorBox(e)); }
  }
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  load();
  return { el: adminShell('users', h('h2', { class: 'section-title' }, 'Utilisateurs'), q, list) };
}
