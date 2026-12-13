# FACTURA — facturation vocale pour commerçants

PWA installable (Android, iPhone, ordinateur), sans étape de compilation et sans bibliothèque JavaScript tierce.
Backend : Supabase (PostgreSQL + authentification par code e-mail + stockage).

## Fonctions
- Connexion « à la WhatsApp » : on saisit son e-mail, on reçoit un lien de confirmation, on clique, l'appareil reste connecté. Pas de mot de passe, pas de code à saisir.
- Facture dictée à voix haute (fr-FR), écran de vérification obligatoire avant enregistrement.
- Historique, recherche, modification, partage, messagerie avec messages vocaux.
- « Écouter la facture » : lecture vocale (vendeur, numéro, produits, total, remise, avance, reste) sans jamais modifier un montant.
- Mode hors-ligne : les factures sont mises en file et synchronisées au retour du réseau.
- Verrouillage par code PIN, administration (visites, installations, factures).

## Mise en route (≈ 20 minutes)
1. Créez un projet sur https://supabase.com (région proche de vos utilisateurs).
2. **SQL Editor** : collez et exécutez `supabase/migrations/0001_init.sql` (rejouable sans danger).
3. **Authentication → Providers → Email** : « Enable Email provider » activé, **« Confirm email » ACTIVÉ** (ne le désactivez jamais), « Secure email change » activé.
4. **Authentication → URL Configuration** (essentiel pour le lien) :
   - **Site URL** : l'adresse exacte de votre application, ex. `https://factura-xxxx.vercel.app/` (avec le `/` final).
   - **Redirect URLs** : ajoutez la même adresse (`https://factura-xxxx.vercel.app/`) et, pour vos essais, `http://localhost:8080/`. Chaque domaine utilisé (domaine personnalisé, préproduction) doit y figurer.
5. **Authentication → Email Templates** : les modèles par défaut fonctionnent sans modification (« Confirm signup » pour un nouvel utilisateur, « Magic Link » pour un compte existant) car ils utilisent `{{ .ConfirmationURL }}`. Traduisez-les si vous voulez. Ne les remplacez pas par un modèle sans lien.
6. **E-mails sans SMTP personnalisé** : le service par défaut de Supabase fonctionne mais est très limité (quelques e-mails par heure pour tout le projet, envoyés seulement aux membres de l'équipe sur les projets récents). Il suffit pour un test ; pour de vrais utilisateurs, configurez ensuite **Authentication → SMTP Settings** (Resend, Brevo…). Aucun changement de code n'est nécessaire.
7. Renseignez `public/config.js` avec `SUPABASE_URL` et `SUPABASE_ANON_KEY` (clé *anon/publishable* uniquement — **jamais** la clé `service_role`). `AUTH_REDIRECT_URL` reste vide : l'application renvoie vers sa propre adresse. Renseignez-la seulement pour imposer une autre adresse (qui doit alors figurer dans les Redirect URLs).
8. Premier administrateur, dans le SQL Editor :
   `update public.profiles set is_admin = true where email = 'vous@exemple.com';`
9. (Recommandé) Extension `pg_cron` : `select cron.schedule('purge-rl','*/30 * * * *','select private.purge_rate_limits()');`
10. `node tools/build.mjs` puis déployez le dossier `public/` (Netlify, Cloudflare Pages, Vercel, Firebase Hosting). Les fichiers `public/_headers` et `vercel.json` appliquent les en-têtes de sécurité.
    Domaine Supabase personnalisé : ajoutez-le dans `connect-src`, `img-src`, `media-src` (en-têtes **et** balise meta de `index.html`).

> Relancez `node tools/build.mjs` après toute modification de `public/` : il régénère la liste de cache et la version du service worker.

## Tests
`npm test` (unitaires + voix) · `npm run test:e2e` (scénarios complets avec Chromium, backend simulé) · `npm run test:sql` (sécurité sur un vrai PostgreSQL).

## Architecture
```
public/            application (servie telle quelle)
  js/core/         http, auth, dom sûr, routeur, formats, calculs
  js/services/     factures, messages, cache hors-ligne, PIN, stats
  js/voice/        reconnaissance, analyse du français, lecture vocale
  js/screens/      un module par écran (chargé à la demande)
  js/ui/           composants (carte facture, lecteur, onglets…)
supabase/migrations/   schéma, RLS, fonctions, stockage
tests/             sql / unitaires / e2e
tools/build.mjs    génération du service worker
docs/              sécurité, stores, confidentialité, montée en charge
```

## Comment fonctionne la connexion par lien
- Nouvel utilisateur : inscription Supabase avec e-mail de confirmation (mot de passe aléatoire jetable, jamais affiché ni conservé). Compte existant : lien magique.
- Le clic renvoie vers l'application avec les jetons dans l'adresse ; `handleAuthRedirect()` (`public/js/services/auth.js`) les vérifie auprès de Supabase, crée la session, efface les jetons de l'adresse puis envoie vers l'accueil ou l'onboarding. Formats pris en charge : `#access_token=…`, `?token_hash=…&type=…`, `#error=…`/`?error=…`. Le flux PKCE (`?code=`) n'est pas utilisé.
- Le lien est valable 1 h (réglage Supabase « Email OTP Expiration ») et ne sert qu'une fois ; un nouveau lien invalide le précédent.
- Si le lien est ouvert dans un autre onglet, l'onglet qui attendait se connecte tout seul. Sur iPhone, une PWA installée a un stockage séparé de Safari : il faut ouvrir le lien dans l'application installée, ou se connecter dans Safari avant d'installer.
- Le message « compte inconnu » de Supabase sert à choisir entre inscription et connexion : un tiers peut donc deviner si une adresse a un compte (comportement inhérent à ce flux).

## Limites assumées
- Aucune application n'est « impossible à pirater » : voir `docs/SECURITE.md` pour ce qui est protégé et ce qui ne l'est pas.
- Le PIN verrouille l'interface ; il ne chiffre pas les jetons stockés sur l'appareil.
- Le service d'e-mail par défaut de Supabase est limité (voir étape 6).
- La reconnaissance vocale de Chrome utilise un service du navigateur et nécessite Internet.
- Les numéros de téléphone déclarés ne sont pas vérifiés (affichés « non vérifié »).
- Messagerie par interrogation périodique (4 s dans une conversation ouverte, 15–30 s ailleurs), pas de temps réel.
- Modification d'une facture impossible hors-ligne.
