# Passage de la connexion par code au lien de confirmation

## Fichiers modifiés
- `public/js/services/auth.js` : `requestCode`/`verifyCode` supprimés. Ajout de `sendLink` (compte existant : `/otp` avec `create_user:false` ; compte inconnu : `/signup` avec confirmation e-mail et mot de passe aléatoire jetable), `resendLink` (`/resend` pour une inscription non confirmée, sinon nouveau lien magique), `redirectUrl` et `handleAuthRedirect` (retour du lien : `#access_token`, `?token_hash`, `#error`/`?error`, `?code` signalé non pris en charge). Session, rafraîchissement des jetons et déconnexion inchangés.
- `public/js/screens/login.js` : écran du code supprimé ; e-mail → « Continuer » → message de confirmation, boutons « Renvoyer le lien » (délai 60 s) et « Modifier l'adresse email », états de chargement et erreurs. Affiche les erreurs de lien (expiré, déjà utilisé).
- `public/js/main.js` : appelle `handleAuthRedirect()` avant le routeur ; le routeur (`router.js`) n'a pas eu besoin de changer.
- `public/js/core/errors.js` : messages « lien » à la place de « code ».
- `public/config.js` : `OTP_LENGTH` retiré, `AUTH_REDIRECT_URL` ajouté (vide par défaut = adresse de l'application).
- `tools/build.mjs` : `_headers` n'est plus pré-chargé par le service worker. `sw.js` régénéré.
- `tests/e2e/mock-backend.mjs`, `tests/e2e/smoke.mjs` : faux serveur et scénarios adaptés au lien.
- `README.md`, `docs/SECURITE.md`, `docs/MONTEE-EN-CHARGE.md` : réglages Supabase et fonctionnement.
Aucun changement du schéma SQL ni des politiques RLS.

## Réglages Supabase
Authentication → URL Configuration : **Site URL** = adresse de l'application (ex. `https://votre-app.vercel.app/`) ; **Redirect URLs** : la même adresse (+ `http://localhost:8080/` pour les essais).
Authentication → Providers → Email : « Confirm email » **activé**. Modèles « Confirm signup » et « Magic Link » par défaut conservés.
