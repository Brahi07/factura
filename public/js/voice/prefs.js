// Préférences vocales UNIQUES pour toute l'application (confirmation, lecture des factures, conversations, messages vocaux).
// Stockées sur l'appareil (localStorage) : aucune donnée sensible, conservées après fermeture de l'application.
export const SPEEDS = Object.freeze([
  { value: 0.75, label: 'Très lent' },
  { value: 0.9, label: 'Lent' },
  { value: 1, label: 'Normal' },
  { value: 1.1, label: 'Légèrement rapide' },
  { value: 1.25, label: 'Rapide' },
  { value: 1.5, label: 'Très rapide' },
]);
export const DEFAULT_SPEED = 1;
const KEY = 'factura:voice';
const listeners = new Set();

const storage = () => { try { return globalThis.localStorage || null; } catch { return null; } };

export function nearestSpeed(x) {
  const n = Number(x);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_SPEED;
  return SPEEDS.reduce((best, s) => (Math.abs(s.value - n) < Math.abs(best - n) ? s.value : best), SPEEDS[0].value);
}
export const speedLabel = (v) => `${String(nearestSpeed(v)).replace('.', ',')}×`;

/** @returns {{ name: string|null, rate: number }}  name : null = automatique, 'piper' = voix naturelle, sinon nom d'une voix de l'appareil */
export function getVoicePref() {
  let raw = {};
  try { raw = JSON.parse(storage()?.getItem(KEY) || '{}') || {}; } catch { raw = {}; }
  return { name: typeof raw.name === 'string' && raw.name ? raw.name : null, rate: raw.rate == null ? DEFAULT_SPEED : nearestSpeed(raw.rate) };
}
export function setVoicePref(pref) {
  const next = { name: pref?.name || null, rate: nearestSpeed(pref?.rate ?? getVoicePref().rate) };
  try { storage()?.setItem(KEY, JSON.stringify(next)); } catch { /* stockage indisponible : la préférence reste valable pour la session */ memory = next; }
  listeners.forEach((fn) => { try { fn(next); } catch { /* ignore */ } });
  return next;
}
let memory = null;
export const getSpeed = () => (memory ? memory.rate : getVoicePref().rate);
export const setSpeed = (v) => setVoicePref({ ...getVoicePref(), rate: v });
export function nextSpeed(current = getSpeed()) {
  const i = SPEEDS.findIndex((s) => s.value === nearestSpeed(current));
  return SPEEDS[(i + 1) % SPEEDS.length].value;
}
/** Abonnement aux changements de préférence (vitesse en direct). Renvoie la fonction de désabonnement. */
export function onVoicePrefChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
