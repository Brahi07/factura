// Thème dynamique : l'administrateur publie une configuration (couleurs, arrondis, image de fond du chat, textes…),
// FACTURA l'applique automatiquement chez tous les utilisateurs, sans modifier le code.
//  - la configuration est validée côté serveur (liste blanche) ET ici (jamais de CSS libre) ;
//  - dernière version gardée en local pour un démarrage instantané, y compris hors connexion ;
//  - rechargée au démarrage, au retour au premier plan et toutes les 5 minutes.
import { getPublishedTheme, themeImageUrl } from './api.js';

const KEY = 'factura:theme:v1';
const root = document.documentElement;
const HEX = /^#[0-9a-f]{6}$/i;
const num = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : null);

const COLOR_VARS = {
  page_bg: ['--bg'], text: ['--ink'], text_muted: ['--muted'], card_bg: ['--card-bg'],
  button_bg: ['--btn-bg'], button_text: ['--btn-fg'], nav_bg: ['--nav-bg'], nav_active: ['--nav-active'],
  chat_bg_color: ['--chat-bg-color'], bubble_mine: ['--bubble-me'], bubble_mine_text: ['--bubble-me-fg'],
  bubble_other: ['--bubble-them'], bubble_other_text: ['--bubble-them-fg'], input_bg: ['--input-bg'], input_border: ['--input-border'],
  voice_bg: ['--voice-bg'], voice_wave: ['--voice-wave'],
};
const RADIUS_VARS = { radius_card: '--radius-card', radius_button: '--radius-btn', radius_input: '--radius-input', radius_bubble: '--radius-bubble' };
const ATTRS = ['data-card-style', 'data-btn-style', 'data-voice-style', 'data-chat-bg', 'data-logo'];

const mix = (hex, white) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `#${c.map((x) => Math.round(x + (255 - x) * white).toString(16).padStart(2, '0')).join('')}`;
};
const shade = (hex, k) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')}`;

const ALL_VARS = [...new Set([
  '--blue', '--blue-dark', '--blue-ink', '--blue-tint', '--blue-line', '--chat-bg-image', '--chat-bg-opacity', '--logo-url',
  ...Object.values(COLOR_VARS).flat(), ...Object.values(RADIUS_VARS)])];

let scope = root;           // élément qui reçoit les variables (la page, ou un aperçu)
let current = null;         // thème publié
let preview = null;         // aperçu admin (non publié)
let timer = null;

/** Applique une configuration sur `el` (par défaut toute l'application). Une configuration vide = design d'origine. */
export function applyConfig(config, el = root) {
  const cfg = config && typeof config === 'object' ? config : {};
  ALL_VARS.forEach((v) => el.style.removeProperty(v));
  ATTRS.forEach((a) => el.removeAttribute(a));
  if (HEX.test(cfg.primary || '')) {
    const p = cfg.primary.toLowerCase();
    el.style.setProperty('--blue', p);
    el.style.setProperty('--blue-dark', HEX.test(cfg.primary_dark || '') ? cfg.primary_dark : shade(p, 0.62));
    el.style.setProperty('--blue-ink', shade(p, 0.55));
    el.style.setProperty('--blue-tint', mix(p, 0.9));
    el.style.setProperty('--blue-line', mix(p, 0.8));
  }
  for (const [key, vars] of Object.entries(COLOR_VARS)) if (HEX.test(cfg[key] || '')) vars.forEach((v) => el.style.setProperty(v, cfg[key]));
  for (const [key, v] of Object.entries(RADIUS_VARS)) { const n = num(cfg[key], 0, 40); if (n !== null && cfg[key] !== undefined && cfg[key] !== null) el.style.setProperty(v, `${n}px`); }
  if (['flat', 'outlined', 'shadow'].includes(cfg.card_style)) el.setAttribute('data-card-style', cfg.card_style);
  if (['solid', 'soft', 'outline'].includes(cfg.button_style)) el.setAttribute('data-btn-style', cfg.button_style);
  if (['bars', 'line', 'pill'].includes(cfg.voice_style)) el.setAttribute('data-voice-style', cfg.voice_style);
  const img = (p) => (/^themes\/[0-9a-f-]{36}\/[a-z0-9._-]{1,80}$/.test(p || '') ? `url("${themeImageUrl(p)}")` : null);
  const bg = img(cfg.chat_bg_image);
  if (bg) {
    el.style.setProperty('--chat-bg-image', bg);
    el.style.setProperty('--chat-bg-opacity', String((num(cfg.chat_bg_opacity ?? 100, 0, 100)) / 100));
    el.setAttribute('data-chat-bg', '1');
  }
  const logo = img(cfg.logo);
  if (logo) { el.style.setProperty('--logo-url', logo); el.setAttribute('data-logo', '1'); }
  if (el === root) {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && HEX.test(cfg.primary || '')) meta.setAttribute('content', cfg.primary);
  }
}

/** Texte personnalisable (accueil…) : renvoie le texte du thème ou, à défaut, celui de l'application. */
export function themeText(key, fallback, vars = {}) {
  const t = (preview || current?.config)?.[key];
  const text = typeof t === 'string' && t.trim() ? t.trim() : fallback;
  return text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
const write = (t) => { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* ignore */ } };

function show(theme) {
  current = theme && theme.config ? theme : null;
  if (!preview) applyConfig(current?.config);
}

/** Démarrage immédiat avec la dernière version connue, puis mise à jour depuis le serveur. */
export function startTheme() {
  restorePreview();
  show(read());
  refreshTheme();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshTheme(); });
  window.addEventListener('online', refreshTheme);
  timer = setInterval(refreshTheme, 5 * 60 * 1000);
}
export const stopTheme = () => clearInterval(timer);

let busy = false;
export async function refreshTheme() {
  if (busy || !navigator.onLine) return;
  busy = true;
  try {
    const t = await getPublishedTheme();
    const known = read();
    if (!t) { if (known) write(null); show(null); return; }
    if (!known || known.id !== t.id || known.version !== t.version) { write(t); show(t); }
  } catch { /* hors ligne : on garde le thème connu */ } finally { busy = false; }
}

/** Aperçu pour l'administrateur : applique une configuration à toute l'application sans la publier. */
export function setPreview(config) {
  preview = config || null;
  applyConfig(preview || current?.config);
  try { sessionStorage.setItem('factura:theme:preview', preview ? JSON.stringify(preview) : ''); } catch { /* ignore */ }
}
export const getPreview = () => preview;
export const getPublished = () => current;
export function restorePreview() {
  try { const s = sessionStorage.getItem('factura:theme:preview'); if (s) { preview = JSON.parse(s); applyConfig(preview); } } catch { /* ignore */ }
}
