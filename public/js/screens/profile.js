// Profil : identité, photo, sécurité (PIN, déconnexion), confidentialité (export, suppression du compte).
import { h } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { store } from '../core/store.js';
import { toast } from '../core/toast.js';
import { messageFor } from '../core/errors.js';
import { normalizePhone, formatPhone } from '../core/format.js';
import { avatar, openSheet, confirmSheet, topbar } from '../ui/components.js';
import { updateProfile, uploadAvatar, deleteAvatarFile, exportMyData, deleteMyAccount } from '../services/api.js';
import { currentUser, signOut } from '../services/auth.js';
import { isPinEnabled, setPin, removePin, validPinFormat } from '../services/pin.js';
import config from '../../config.js';
import { frenchVoices, getVoicePref, setVoicePref, say, unlockAudio, naturalVoiceConfigured } from '../voice/speak.js';
import { speedSelect } from '../ui/speed-control.js';
import { setSpeed } from '../voice/prefs.js';

async function resizeToSquareJpeg(file, size = 256) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('image'))), 'image/jpeg', 0.85));
}

export default async function profileScreen({ navigate }) {
  const user = currentUser();
  let profile = store.get('profile') || {};

  const input = (id, label, value, props = {}) => {
    const i = h('input', { class: 'input', id, value: value || '', ...props });
    return { i, el: h('div', { class: 'field' }, h('label', { for: id }, label), i) };
  };
  const shop = input('shop', 'Nom / boutique', profile.shop_name, { maxlength: 100, autocomplete: 'organization' });
  const shopPhone = input('shopphone', 'Téléphone sur les factures', formatPhone(profile.shop_phone), { type: 'tel', inputmode: 'tel', placeholder: `+${config.DEFAULT_COUNTRY_CODE} 70 12 34 56` });
  const name = input('dname', 'Nom affiché dans la messagerie', profile.display_name, { maxlength: 100, autocomplete: 'name' });
  const phone = input('cphone', 'Numéro de contact (messagerie)', formatPhone(profile.phone), { type: 'tel', inputmode: 'tel', placeholder: `+${config.DEFAULT_COUNTRY_CODE} 70 12 34 56` });
  const err = h('p', { class: 'error-text', role: 'alert' });
  const avatarSlot = h('div');
  const paintAvatar = () => avatarSlot.replaceChildren(avatar(profile.display_name, profile.avatar_url, 'xl'));
  paintAvatar();

  const saveBtn = h('button', { class: 'btn upper', type: 'button' }, 'Enregistrer');
  saveBtn.addEventListener('click', async () => {
    const sp = shopPhone.i.value.trim() ? normalizePhone(shopPhone.i.value, config.DEFAULT_COUNTRY_CODE) : null;
    const cp = phone.i.value.trim() ? normalizePhone(phone.i.value, config.DEFAULT_COUNTRY_CODE) : null;
    if ((shopPhone.i.value.trim() && !sp) || (phone.i.value.trim() && !cp)) { err.textContent = 'Numéro de téléphone invalide.'; return; }
    if (!shop.i.value.trim()) { err.textContent = 'Indiquez le nom de votre boutique.'; return; }
    err.textContent = ''; saveBtn.disabled = true;
    try {
      profile = await updateProfile(user.id, { shop_name: shop.i.value.trim(), shop_phone: sp, display_name: name.i.value.trim(), phone: cp });
      store.set('profile', profile);
      toast('Profil enregistré.', { type: 'success' });
    } catch (e) { err.textContent = messageFor(e); }
    saveBtn.disabled = false;
  });

  // ----- Photo -----
  const fileInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0]; fileInput.value = '';
    if (!f) return;
    if (!/^image\//.test(f.type)) { toast('Choisissez une image.', { type: 'error' }); return; }
    try {
      const blob = await resizeToSquareJpeg(f);
      const url = await uploadAvatar(user.id, blob, profile.avatar_url);
      profile = await updateProfile(user.id, { avatar_url: url });
      store.set('profile', profile); paintAvatar();
      toast('Photo mise à jour.', { type: 'success' });
    } catch (e) { toast(e.name === 'ApiError' ? messageFor(e) : 'Image illisible.', { type: 'error' }); }
  });

  // ----- PIN -----
  const pinSlot = h('div');
  function paintPin() {
    const on = isPinEnabled();
    const sw = h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: on, 'aria-label': 'Verrouillage par code PIN' }), h('span'));
    sw.querySelector('input').addEventListener('change', async (e) => {
      if (e.target.checked) { e.target.checked = false; openPinSheet(); }
      else if (await confirmSheet({ title: 'Désactiver le verrouillage ?', confirmLabel: 'Désactiver' })) { removePin(); paintPin(); }
      else e.target.checked = true;
    });
    pinSlot.replaceChildren(h('div', { class: 'set-row' }, h('div', null, h('h3', null, 'Verrouillage par code'), h('p', null, 'Demande un code PIN à chaque ouverture de l’application.')), sw));
  }
  function openPinSheet() {
    const a = h('input', { class: 'input otp', type: 'password', inputmode: 'numeric', maxlength: 6, placeholder: '••••', autocomplete: 'off', 'aria-label': 'Nouveau code' });
    const b = h('input', { class: 'input otp', type: 'password', inputmode: 'numeric', maxlength: 6, placeholder: '••••', autocomplete: 'off', 'aria-label': 'Confirmer le code' });
    const e = h('p', { class: 'error-text', role: 'alert' });
    const sheet = openSheet(h('div', null,
      h('h2', null, 'Choisir un code PIN'), h('p', { class: 'hint' }, '4 à 6 chiffres. Évitez 0000 ou 1234.'),
      h('div', { class: 'field' }, h('label', null, 'Code'), a), h('div', { class: 'field' }, h('label', null, 'Confirmer'), b), e,
      h('button', { class: 'btn', type: 'button', onClick: async () => {
        if (!validPinFormat(a.value)) { e.textContent = 'Le code doit contenir 4 à 6 chiffres.'; return; }
        if (/^(\d)\1+$/.test(a.value) || ['1234', '123456', '4321', '0123'].includes(a.value)) { e.textContent = 'Ce code est trop simple.'; return; }
        if (a.value !== b.value) { e.textContent = 'Les deux codes sont différents.'; return; }
        await setPin(a.value); sheet.close(); paintPin(); toast('Verrouillage activé.', { type: 'success' });
      } }, 'Activer')));
  }
  paintPin();

  // ----- Confidentialité -----
  const improve = h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: profile.improve_opt_in !== false, 'aria-label': 'Aider à améliorer FACTURA' }), h('span'));
  improve.querySelector('input').addEventListener('change', async (e) => {
    try { profile = await updateProfile(user.id, { improve_opt_in: e.target.checked }); store.set('profile', profile); }
    catch (ex) { e.target.checked = !e.target.checked; toast(messageFor(ex), { type: 'error' }); }
  });

  async function exportData() {
    try {
      const data = await exportMyData();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = h('a', { href: url, download: 'factura-mes-donnees.json' });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { toast(messageFor(e), { type: 'error' }); }
  }

  function deleteAccount() {
    const conf = h('input', { class: 'input', placeholder: 'SUPPRIMER', autocomplete: 'off', autocapitalize: 'characters', 'aria-label': 'Tapez SUPPRIMER pour confirmer' });
    const e = h('p', { class: 'error-text', role: 'alert' });
    const go = h('button', { class: 'btn danger', type: 'button', disabled: true }, 'Supprimer définitivement mon compte');
    conf.addEventListener('input', () => { go.disabled = conf.value.trim().toUpperCase() !== 'SUPPRIMER'; });
    const sheet = openSheet(h('div', null,
      h('h2', null, 'Supprimer mon compte'),
      h('p', { class: 'hint' }, 'Vos factures, vos conversations et vos données seront effacées définitivement. Cette action est irréversible. Tapez SUPPRIMER pour confirmer.'),
      conf, e, h('div', { style: { height: '12px' } }), go));
    go.addEventListener('click', async () => {
      go.disabled = true;
      try {
        if (profile.avatar_url) await deleteAvatarFile(profile.avatar_url);
        await deleteMyAccount();
        sheet.close();
        await signOut();
        toast('Votre compte a été supprimé.', { type: 'success' });
      } catch (ex) { e.textContent = messageFor(ex); go.disabled = false; }
    });
  }

  // Voix de lecture : une seule voix pour la confirmation, la lecture des factures et la conversation
  const voiceSel = h('select', { class: 'input', id: 'voice-select', 'aria-label': 'Voix de lecture' });
  const fillVoices = () => {
    const pref = getVoicePref();
    const opts = [h('option', { value: '' }, naturalVoiceConfigured() ? 'Automatique (voix naturelle FACTURA)' : 'Voix automatique')];
    if (naturalVoiceConfigured()) opts.push(h('option', { value: 'piper', selected: pref.name === 'piper' }, 'Voix naturelle FACTURA (Siwis)'));
    opts.push(...frenchVoices().map((v) => h('option', { value: v.name, selected: v.name === pref.name }, `Appareil : ${v.name}${v.localService ? '' : ' (en ligne)'}`)));
    voiceSel.replaceChildren(...opts);
  };
  fillVoices();
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.addEventListener?.('voiceschanged', fillVoices);
  const rateSel = speedSelect();
  const saveVoice = () => { setVoicePref({ name: voiceSel.value || null, rate: rateSel.value }); setSpeed(rateSel.value); };
  voiceSel.addEventListener('change', saveVoice);


  const installEv = store.get('installPrompt');

  const el = h('main', { class: 'screen' },
    topbar('Profil', { onBack: () => navigate('/home') }),
    h('div', { class: 'section-title' }, 'Facturation'),
    shop.el, shopPhone.el,
    h('div', { class: 'divider', style: { margin: '8px 0 22px' } }),
    h('div', { class: 'section-title' }, 'Messagerie'),
    h('div', { class: 'profile-photo' }, avatarSlot,
      h('div', null, h('p', { class: 'hint', style: { marginBottom: '8px' } }, user.email),
        h('button', { class: 'btn small outline', type: 'button', onClick: () => fileInput.click() }, icon('camera', { size: 20 }), 'Changer la photo'), fileInput)),
    name.el, phone.el, err, saveBtn,
    h('hr', { class: 'divider' }),
    h('div', { class: 'section-title' }, 'Sécurité'),
    h('div', { class: 'set-row' },
      h('div', null, h('h3', null, 'Mot de passe'), h('p', null, 'Définissez ou changez votre mot de passe de connexion.')),
      h('a', { class: 'btn small outline', href: '#/password', style: { textDecoration: 'none' } }, 'Modifier')),
    pinSlot,
    h('div', { class: 'stack', style: { marginTop: '16px' } },
      h('button', { class: 'btn outline', type: 'button', onClick: async () => { if (await confirmSheet({ title: 'Se déconnecter ?', text: 'Vous devrez vous reconnecter avec votre email et votre mot de passe.', confirmLabel: 'Se déconnecter' })) await signOut(); } }, icon('log-out', { size: 22 }), 'Se déconnecter'),
      h('button', { class: 'btn danger-outline', type: 'button', onClick: async () => { if (await confirmSheet({ title: 'Déconnecter tous les appareils ?', text: 'Utile si vous avez perdu votre téléphone.', confirmLabel: 'Tout déconnecter', danger: true })) await signOut({ everywhere: true }); } }, icon('shield', { size: 22 }), 'Déconnecter tous mes appareils')),
    h('hr', { class: 'divider' }),
    h('div', { class: 'section-title' }, 'Voix et produits'),
    h('div', { class: 'field' }, h('label', { for: 'voice-select' }, 'Voix de lecture'), voiceSel),
    h('div', { class: 'two' }, h('div', { class: 'field' }, h('label', { for: 'voice-rate' }, 'Vitesse'), rateSel),
      h('div', { class: 'field' }, h('label', null, ' '), h('button', { class: 'btn outline small', type: 'button', id: 'voice-test', onClick: () => { saveVoice(); unlockAudio(); say('Bonjour, voici ma voix. Total : cent dix mille francs.'); } }, icon('volume', { size: 20 }), 'Écouter'))),
    h('a', { class: 'btn outline', href: '#/products', style: { textDecoration: 'none' } }, icon('box', { size: 22 }), 'Mes produits'),
    h('hr', { class: 'divider' }),
    h('div', { class: 'set-row' },
      h('div', null, h('h3', null, 'Aider à améliorer FACTURA'), h('p', null, 'Partage anonyme des prononciations de produits que vous avez corrigées plusieurs fois. Jamais vos clients, prix, factures ni votre numéro.')),
      improve),
    h('div', { class: 'stack', style: { marginTop: '18px' } },
      h('button', { class: 'btn outline', type: 'button', onClick: exportData }, icon('download', { size: 22 }), 'Exporter mes données'),
      installEv ? h('button', { class: 'btn soft', type: 'button', onClick: async () => { installEv.prompt(); await installEv.userChoice; store.set('installPrompt', null); } }, icon('phone', { size: 22 }), 'Installer l’application') : null,
      profile.is_admin ? h('a', { class: 'btn soft', href: '#/admin', style: { textDecoration: 'none' } }, icon('chart', { size: 22 }), 'Administration') : null),
    h('hr', { class: 'divider' }),
    h('div', { class: 'danger-zone' },
      h('div', null, h('h3', null, 'Zone sensible'), h('p', { class: 'hint' }, 'Supprimer définitivement votre compte et toutes vos données.')),
      h('button', { class: 'btn danger-outline', type: 'button', onClick: deleteAccount }, icon('trash', { size: 22 }), 'Supprimer mon compte')),
    h('p', { class: 'ver' }, 'Factura 1.0'));

  return { el };
}
