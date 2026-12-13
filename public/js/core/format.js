// Formats d'affichage (fr-FR, francs CFA).

const NBSP = ' '; // espace fine insécable comme séparateur de milliers

export function formatNumber(n) {
  const v = Math.round(Number(n) || 0);
  const s = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return v < 0 ? `-${s}` : s;
}

export function formatCfa(n) {
  return `${formatNumber(n)} F CFA`;
}

export function formatQty(q) {
  const n = Number(q);
  if (Number.isInteger(n)) return String(n);
  return String(Math.round(n * 1000) / 1000).replace('.', ',');
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** « 2026-11-12 » -> « 12 novembre 2026 » (sans fuseau horaire : pas de décalage de jour). */
export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const pad = (n) => String(n).padStart(2, '0');

/** Heure du jour -> « 20:32 », sinon « 14/10 ». */
export function formatChatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

export function formatClock(iso) {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDayLabel(iso) {
  const d = new Date(iso);
  const now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Aujourd’hui';
  if (d.toDateString() === y.toDateString()) return 'Hier';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatDateTime(d) {
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export function invoiceNumber(n) {
  return `FAC-${String(n).padStart(4, '0')}`;
}

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return (parts[0][0] + (parts.length > 1 ? parts[1][0] : '')).toUpperCase();
}

/** Numéro saisi -> « +226XXXXXXXX ». Retourne null si invalide. 8 chiffres => Burkina Faso (+226). */
export function normalizePhone(input, defaultCountry = '226') {
  let s = String(input || '').replace(/[\s().-]/g, '');
  if (!s) return null;
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+')) {
    if (/^\d{8}$/.test(s)) s = `+${defaultCountry}${s}`;
    else if (/^\d{9,15}$/.test(s)) s = `+${s}`;
  }
  return /^\+\d{8,15}$/.test(s) ? s : null;
}

export function formatPhone(p) {
  const s = String(p || '');
  const m = /^\+226(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(s);
  return m ? `+226 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : s;
}

export function isEmail(s) {
  return /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim()) && String(s).length <= 254;
}
