// État global minimal (publication / abonnement).

const state = {
  session: null,       // { user, access_token, ... } (voir services/auth.js)
  profile: null,       // ligne profiles de l'utilisateur
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  pending: 0,          // éléments de la file d'attente hors-ligne
  unread: 0,           // messages non lus (pastille sur l'onglet Messages)
  installPrompt: null, // événement beforeinstallprompt différé
  locked: false,
};

const listeners = new Map();

export const store = {
  get: (key) => state[key],
  set(key, value) {
    if (state[key] === value) return;
    state[key] = value;
    (listeners.get(key) || []).forEach((fn) => fn(value));
  },
  on(key, fn) {
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => listeners.get(key).delete(fn);
  },
};
