# Authentification : e-mail + mot de passe (remplace le code/lien magique)

## Fichiers modifiés ou ajoutés
- `supabase/migrations/0002_signup_full_name.sql` (**nouveau**) : le déclencheur de création de profil lit `full_name` à l'inscription. Aucune table, politique RLS ni donnée existante modifiée. Idempotent.
- `public/js/services/auth.js` : `signUp`, `resendVerification`, `signIn`, `requestPasswordReset`, `updatePassword`, `checkPassword`, `handleAuthRedirect` (vérification d'adresse + réinitialisation ; `type=recovery` verrouille l'accès à l'écran du nouveau mot de passe). Session persistante, rafraîchissement et déconnexion conservés. Plus de code ni de lien magique.
- `public/js/screens/login.js` (réécrit), `signup.js`, `forgot.js`, `password.js` (**nouveaux**), `public/js/ui/auth-form.js` (composants communs), `public/css/screens.css` (champ mot de passe).
- `public/js/core/router.js` : routes `/signup`, `/forgot`, `/reset-password`, `/password`.
- `public/js/main.js` : retour des liens avant le routeur ; garde « mot de passe à définir » ; **correction d'un défaut** : se reconnecter avec le même compte sans recharger la page ne redirigeait pas.
- `public/js/screens/onboarding.js` : prénom/nom préremplis depuis le nom complet. `profile.js` : rubrique « Mot de passe ». `core/errors.js`, `public/config.js` (`AUTH_REDIRECT_URL`).
- `tests/` : faux serveur et scénarios E2E, test SQL n°28 ; `tests/sql/run.sh` applique 0002.

## Réglages Supabase
Voir README, étapes 2 à 6 : migration 0002 ; **Confirm email activé** ; Site URL et Redirect URLs ; modèles « Confirm signup » et « Reset Password » par défaut ; SMTP personnalisé avant la production.
