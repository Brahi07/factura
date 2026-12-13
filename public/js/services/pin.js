// Verrouillage de l'application par code PIN (comme « Verrouillage de l'écran » de WhatsApp).
//  - PIN de 4 à 6 chiffres, jamais stocké en clair : PBKDF2-SHA256 (210 000 itérations) + sel aléatoire ;
//  - temporisation croissante après les échecs ; effacement de la session locale après 10 échecs ;
//  - verrouillage automatique au démarrage et après 60 s en arrière-plan.
// Limite assumée : ce code protège contre une personne qui emprunte le téléphone déverrouillé,
// pas contre un attaquant qui contrôle l'appareil (voir docs/SECURITE.md).

const KEY = 'factura.pin.v1';
const ITER = 210000;
const MAX_FAILS = 10;

const enc = new TextEncoder();
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
function write(v) {
  try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* ignore */ }
}

async function derive(pin, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i += 1) r |= a[i] ^ b[i];
  return r === 0;
}

export const isPinEnabled = () => !!read();
export const validPinFormat = (pin) => /^\d{4,6}$/.test(pin);

export async function setPin(pin) {
  if (!validPinFormat(pin)) throw new Error('invalid_pin');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt, ITER);
  write({ salt: toB64(salt), hash: toB64(hash), iter: ITER, fails: 0, until: 0 });
}

export function removePin() { write(null); }

export function lockoutRemainingMs() {
  const r = read();
  return r ? Math.max(0, (r.until || 0) - Date.now()) : 0;
}

/** @returns {Promise<{ok: boolean, wipe?: boolean, waitMs?: number, left?: number}>} */
export async function verifyPin(pin) {
  const r = read();
  if (!r) return { ok: true };
  const wait = lockoutRemainingMs();
  if (wait > 0) return { ok: false, waitMs: wait };
  const hash = new Uint8Array(await derive(pin, fromB64(r.salt), r.iter));
  if (constantTimeEqual(hash, new Uint8Array(fromB64(r.hash)))) {
    write({ ...r, fails: 0, until: 0 });
    return { ok: true };
  }
  const fails = (r.fails || 0) + 1;
  if (fails >= MAX_FAILS) { write(null); return { ok: false, wipe: true }; }
  // 3 premiers essais libres, puis 30 s, 1 min, 2 min, 5 min…
  const delays = [0, 0, 0, 30, 60, 120, 300, 600, 900];
  const waitMs = (delays[fails - 1] ?? 900) * 1000;
  write({ ...r, fails, until: Date.now() + waitMs });
  return { ok: false, waitMs, left: MAX_FAILS - fails };
}
