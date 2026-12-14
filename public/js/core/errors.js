// Messages d'erreur en français, jamais de détails techniques à l'écran.

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', network = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.network = network;
  }
}

const BY_CODE = {
  rate_limited: 'Trop de tentatives. Patientez quelques minutes puis réessayez.',
  blocked: 'Impossible d’envoyer ce message à ce contact.',
  user_not_found: 'Utilisateur introuvable.',
  invoice_not_found: 'Facture introuvable.',
  invalid_query: 'Saisissez une adresse email complète ou un numéro avec indicatif (ex. +226 70 12 34 56).',
  invalid_items: 'La facture doit contenir entre 1 et 100 lignes.',
  invalid_item_name: 'Chaque ligne doit avoir un nom (120 caractères maximum).',
  invalid_item_number: 'Vérifiez les quantités et les prix : nombres positifs, prix en francs entiers.',
  invalid_discount: 'La remise ne peut pas dépasser le montant de la facture.',
  invalid_advance: 'L’avance ne peut pas dépasser le total à payer.',
  empty_message: 'Le message est vide.',
  invalid_voice: 'Message vocal invalide.',
  forbidden: 'Action non autorisée.',
  otp_expired: 'Ce lien a expiré ou a déjà été utilisé. Demandez-en un nouveau.',
  over_email_send_rate_limit: 'Trop d’e-mails demandés. Patientez quelques minutes puis réessayez.',
  email_rate_limit_exceeded: 'Trop d’e-mails demandés. Patientez quelques minutes puis réessayez.',
  invalid_credentials: 'Adresse email ou mot de passe incorrect.',
  email_not_confirmed: 'Votre adresse email n’est pas encore vérifiée. Ouvrez l’e-mail de vérification reçu à l’inscription.',
  weak_password: 'Mot de passe trop faible. Choisissez-en un plus long, avec des lettres et des chiffres.',
  same_password: 'Choisissez un mot de passe différent de l’ancien.',
  verification_disabled: 'Configuration du serveur incorrecte : la vérification des e-mails doit être activée dans Supabase.',
  over_request_rate_limit: 'Trop de tentatives. Patientez quelques minutes.',
  validation_failed: 'Adresse email invalide.',
  email_address_invalid: 'Adresse email invalide.',
  signup_disabled: 'Les inscriptions sont fermées pour le moment.',
};

export function messageFor(err) {
  if (!err) return 'Une erreur est survenue.';
  if (err.network) return 'Pas de connexion Internet. Réessayez quand le réseau revient.';
  if (err.code && BY_CODE[err.code]) return BY_CODE[err.code];
  if (err.status === 429) return BY_CODE.rate_limited;
  if (err.status === 401) return 'Votre session a expiré. Reconnectez-vous.';
  if (err.status === 403) return BY_CODE.forbidden;
  if (err.status >= 500) return 'Le service est momentanément indisponible. Réessayez dans un instant.';
  return err.message && !/^[A-Za-z_]+$/.test(err.message) ? err.message : 'Une erreur est survenue. Réessayez.';
}
