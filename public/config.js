// Configuration publique de FACTURA — À REMPLIR UNE SEULE FOIS après création du projet Supabase.
// (Supabase > Project Settings > API). La clé « anon » est PUBLIQUE par conception : la sécurité repose
// sur les règles RLS de la base (voir supabase/migrations/0001_init.sql), jamais sur le secret de cette clé.
// NE METTEZ JAMAIS la clé « service_role » ici.

export default {
  SUPABASE_URL: 'https://ovmfxixgtofkqeruvdic.supabase.co',        // ex. 'https://abcdxyz.supabase.co'
  SUPABASE_ANON_KEY: 'sb_publishable_M5tZBcHZpYIoIlrMBWuU6w_ctkFuueR',   // ex. 'eyJhbGciOi...'
  // Adresse où Supabase renvoie l'utilisateur après un clic sur le lien reçu par e-mail.
  // Laissez vide : l'application utilise sa propre adresse (celle où elle est hébergée).
  // Si vous la renseignez (ex. 'https://factura.mondomaine.com/'), elle doit figurer dans
  // Supabase > Authentication > URL Configuration > Redirect URLs.
  AUTH_REDIRECT_URL: '',
  // Voix naturelle (ECHO PIPER / Piper TTS sur Render). Laissez TTS_URL vide pour n'utiliser que la voix de l'appareil.
  TTS_URL: '',                       // ECHO PIPER en pause (https://echo-piper.onrender.com) : voix de l'appareil uniquement
  TTS_VOICE: 'fr_FR-siwis-medium',   // À VÉRIFIER dans GET /voices (nom exact de la voix Siwis installée)
  TTS_WAIT_MS: 6000,                 // attente maximale avant de basculer sur la voix de l'appareil
  DEFAULT_COUNTRY_CODE: '226',
  SUPPORT_EMAIL: '',
};
