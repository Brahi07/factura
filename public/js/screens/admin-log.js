// Journal des actions administrateur (lecture seule).
import { h } from '../core/dom.js';
import { formatDateTime } from '../core/format.js';
import * as api from '../services/api.js';
import { adminShell, errorBox } from '../ui/admin-shell.js';

const LABELS = { admin_suspend: 'Suspension', admin_reactivate: 'Réactivation', admin_theme_save: 'Brouillon enregistré', admin_theme_publish: 'Thème publié', admin_theme_restore: 'Ancien thème restauré', admin_theme_reset: 'Retour au design d’origine', admin_theme_discard: 'Brouillon supprimé' };

export default async function adminLog() {
  const list = h('div', { id: 'audit-list' }, h('p', { class: 'hint' }, 'Chargement…'));
  api.adminAudit(100).then((rows) => {
    list.replaceChildren(rows.length ? h('ul', { class: 'audit' }, ...rows.map((r) => h('li', { class: 'audit-row' },
      h('strong', null, LABELS[r.action] || r.action), ` — ${r.admin || 'admin'} · ${formatDateTime(new Date(r.at))}`,
      r.meta && (r.meta.reason || r.meta.name) ? h('div', { class: 'sub' }, r.meta.reason || r.meta.name) : null))) : h('p', { class: 'hint' }, 'Aucune action pour le moment.'));
  }).catch((e) => list.replaceChildren(errorBox(e)));
  return { el: adminShell('log', h('h2', { class: 'section-title' }, 'Journal des actions administrateur'), list) };
}
