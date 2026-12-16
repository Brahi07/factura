// Accès aux données (une fonction = un appel). Aucune logique d'interface ici.
import { rest, rpc, request, publicStorageUrl, storageBase } from './http.js';
import { uuid } from '../core/dom.js';

// ---------- Profil ----------
export async function getProfile(uid) {
  const rows = await rest(`profiles?id=eq.${uid}&select=*`);
  return rows[0] || null;
}

export async function updateProfile(uid, patch) {
  const rows = await rest(`profiles?id=eq.${uid}`, { method: 'PATCH', body: patch, prefer: 'return=representation' });
  return rows[0];
}

export async function uploadAvatar(uid, blob, previousUrl) {
  const path = `${uid}/${uuid()}.jpg`;
  await request(`/storage/v1/object/avatars/${path}`, {
    method: 'POST', body: blob, rawBody: true, headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, timeout: 30000,
  });
  if (previousUrl) {
    const old = previousUrl.split('/object/public/avatars/')[1];
    if (old && old.startsWith(`${uid}/`)) request(`/storage/v1/object/avatars/${old}`, { method: 'DELETE', expect: 'none' }).catch(() => {});
  }
  return publicStorageUrl('avatars', path);
}

export async function deleteAvatarFile(url) {
  const old = String(url || '').split('/object/public/avatars/')[1];
  if (old) await request(`/storage/v1/object/avatars/${old}`, { method: 'DELETE', expect: 'none' }).catch(() => {});
}

// ---------- Factures ----------
const LIST_COLS = 'id,number,client_name,total,issued_on,created_at';

export function listInvoices({ before, limit = 40 } = {}) {
  const cursor = before ? `&created_at=lt.${encodeURIComponent(before)}` : '';
  return rest(`invoices?select=${LIST_COLS}&order=created_at.desc&limit=${limit}${cursor}`);
}

export async function getInvoice(id) {
  const rows = await rest(`invoices?id=eq.${id}&select=*`);
  return rows[0] || null;
}

export async function getInvoiceByClientId(clientId) {
  const rows = await rest(`invoices?client_id=eq.${clientId}&select=*`);
  return rows[0] || null;
}

/** Création idempotente : renvoyer la même facture (même client_id) ne crée jamais de doublon. */
export async function createInvoice(payload) {
  const rows = await rest('invoices?on_conflict=owner_id,client_id', {
    method: 'POST', body: payload, prefer: 'resolution=ignore-duplicates,return=representation',
  });
  if (rows && rows[0]) return rows[0];
  return getInvoiceByClientId(payload.client_id);
}

export async function updateInvoice(id, patch) {
  const rows = await rest(`invoices?id=eq.${id}`, { method: 'PATCH', body: patch, prefer: 'return=representation' });
  return rows[0];
}

// ---------- Messagerie ----------
export const findUser = (q) => rpc('find_user_limited', { p_query: q });
export const openConversation = (otherId) => rpc('open_conversation', { p_other: otherId });
export const myConversations = (o = {}) => rpc('my_conversations', {}, { dedupe: true, ...o });
export async function conversationInfo(id) {
  const rows = await rpc('conversation_info', { p_conversation: id });
  return rows[0] || null;
}
export const markRead = (id) => rpc('mark_read', { p_conversation: id }, { expect: 'none' });
export const setBlocked = (target, blocked) => rpc('set_blocked', { p_target: target, p_blocked: blocked }, { expect: 'none' });

const MSG_COLS = 'id,sender_id,kind,body,voice_path,voice_seconds,invoice_id,invoice_snapshot,created_at,read_at,client_id';

export function listMessages(convId, { after, before, limit = 40 } = {}) {
  let q = `messages?conversation_id=eq.${convId}&select=${MSG_COLS}&order=created_at.desc&limit=${limit}`;
  if (after) q += `&created_at=gt.${encodeURIComponent(after)}`;
  if (before) q += `&created_at=lt.${encodeURIComponent(before)}`;
  return rest(q);
}

export async function sendMessage(msg) {
  const rows = await rest('messages?on_conflict=sender_id,client_id', {
    method: 'POST', body: msg, prefer: 'resolution=ignore-duplicates,return=representation',
  });
  return rows && rows[0];
}

export async function uploadVoice(convId, blob, type) {
  const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
  const path = `${convId}/${uuid()}.${ext}`;
  await request(`/storage/v1/object/voice/${path}`, {
    method: 'POST', body: blob, rawBody: true, headers: { 'Content-Type': type, 'x-upsert': 'false' }, timeout: 60000,
  });
  return path;
}

export async function voiceUrl(path) {
  const r = await request(`/storage/v1/object/sign/voice/${path}`, { method: 'POST', body: { expiresIn: 900 } });
  return `${storageBase()}${r.signedURL}`;
}

// ---------- Statistiques, confidentialité ----------
export const trackEvent = (kind, id) => rpc('track_event', { p_kind: kind, p_event_id: id }, { expect: 'none', quiet: true });
export const adminStats = (days = 60) => rpc('admin_stats', { p_days: days });
export const submitCorrections = (items) => rpc('submit_corrections', { p_items: items }, { expect: 'none' });
export const deleteMyAccount = () => rpc('delete_my_account', {}, { expect: 'none' });

/** Export des données personnelles (droit d'accès). */
export async function exportMyData() {
  const [profile, invoices, products] = await Promise.all([
    rest('profiles?select=*'),
    rest('invoices?select=*&order=created_at.asc&limit=5000'),
    rest('user_products?select=name,unit,aliases,prices,uses,last_used_at&limit=500').catch(() => []),
  ]);
  return { exported_at: new Date().toISOString(), profile: profile[0], invoices, products };
}

// ---------- Mémoire personnelle des produits (isolée par utilisateur : RLS) ----------
export const listProducts = () => rest('user_products?select=id,name,unit,aliases,prices,uses,last_used_at&order=last_used_at.desc&limit=500');
export const rememberProducts = (items) => rpc('remember_products', { p_items: items }, { expect: 'none' });
export const deleteProduct = (id) => rest(`user_products?id=eq.${id}`, { method: 'DELETE', expect: 'none' });

// ---------- Administration (chaque fonction vérifie le rôle côté serveur) ----------
export const reportClientError = (message, source) => rpc('report_client_error', { p_message: String(message || '').slice(0, 300), p_source: source ? String(source).slice(0, 200) : null }, { expect: 'none', quiet: true });
export const getPublishedTheme = () => rpc('get_published_theme', {}, { dedupe: true, quiet: true });
export const adminOverview = () => rpc('admin_overview', {});
export const adminSeries = (from, to, bucket) => rpc('admin_series', { p_from: from, p_to: to, p_bucket: bucket });
export const adminHealth = () => rpc('admin_health', {});
export const adminUsers = (query, limit = 25, offset = 0) => rpc('admin_users', { p_query: query || '', p_limit: limit, p_offset: offset });
export const adminSetSuspended = (id, suspended, reason) => rpc('admin_set_suspended', { p_user: id, p_suspended: suspended, p_reason: reason || null }, { expect: 'none' });
export const adminAudit = (limit = 50) => rpc('admin_audit', { p_limit: limit });
export const adminThemeList = () => rpc('admin_theme_list', {});
export const adminThemeSave = (id, name, config) => rpc('admin_theme_save', { p_id: id || null, p_name: name, p_config: config });
export const adminThemePublish = (id) => rpc('admin_theme_publish', { p_id: id });
export const adminThemeUnpublish = () => rpc('admin_theme_unpublish', {}, { expect: 'none' });
export const adminThemeDeleteDraft = (id) => rpc('admin_theme_delete_draft', { p_id: id }, { expect: 'none' });
export async function uploadThemeImage(blob, ext) {
  const path = `themes/${uuid()}/${uuid().slice(0, 8)}.${ext}`;
  await request(`/storage/v1/object/theme/${path}`, {
    method: 'POST', body: blob, rawBody: true, headers: { 'Content-Type': blob.type, 'x-upsert': 'false' }, timeout: 30000,
  });
  return path;
}
export const themeImageUrl = (path) => publicStorageUrl('theme', path);
