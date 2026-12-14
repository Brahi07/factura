# FACTURA — facturation vocale pour commerçants

PWA installable (Android, iPhone, ordinateur), sans étape de compilation et sans bibliothèque JavaScript tierce.
Backend : Supabase (PostgreSQL + authentification par code e-mail + stockage).

## Fonctions
- Inscription (nom, e-mail, mot de passe) avec vérification de l'e-mail **une seule fois**, puis connexion classique e-mail + mot de passe. L'appareil reste connecté jusqu'à la déconnexion volontaire. Mot de passe oublié par e-mail.
- Facture dictée à voix haute (fr-FR), écran de vérification obligatoire avant enregistrement.
- Historique, recherche, modification, partage, messagerie avec messages vocaux.
- « Écouter la facture » : lecture vocale (vendeur, numéro, produits, total, remise, avance, reste) sans jamais modifier un montant.
- Mode hors-ligne : les factures sont mises en file et synchronisées au retour du réseau.
- Verrouillage par code PIN, administration (visites, installations, factures).

## Mise en route (≈ 20 minutes)
1. Créez un projet sur https://supabase.com (région proche de vos utilisateurs).
2. **SQL Editor** : exécutez dans l'ordre `supabase/migrations/0001_init.sql` puis `0002_signup_full_name.sql`, puis `0003_user_products.sql` (rejouables sans danger). **Projet déjà en service : n'exécutez que `0003`** (il ajoute seulement la table `user_products` avec ses règles RLS ; il ne touche ni aux comptes, ni aux profils, ni aux factures).
3. **Authentication → Providers → Email** : « Enable Email provider » activé, **« Confirm email » ACTIVÉ** (c'est lui qui interdit l'accès tant que l'adresse n'est pas vérifiée : sans lui, l'application refuse l'inscription), « Secure password change » activé. Longueur minimale du mot de passe : 8 (l'application exige 8 caractères avec lettres et chiffre).
4. **Authentication → URL Configuration** (essentiel pour les liens) :
   - **Site URL** : l'adresse exacte de votre application, ex. `https://factura-xxxx.vercel.app/` (avec le `/` final).
   - **Redirect URLs** : ajoutez la même adresse (`https://factura-xxxx.vercel.app/`) et, pour vos essais, `http://localhost:8080/`. Chaque domaine utilisé (domaine personnalisé, préproduction) doit y figurer.
5. **Authentication → Email Templates** : les modèles par défaut fonctionnent sans modification : **« Confirm signup »** (vérification à l'inscription) et **« Reset Password »** (réinitialisation). Ils utilisent `{{ .ConfirmationURL }}` : ne les remplacez pas par un modèle sans lien. Vous pouvez les traduire en français. Ne raccourcissez pas la durée de validité des liens (1 h par défaut).
6. **E-mails sans SMTP personnalisé** : le service par défaut de Supabase fonctionne mais est très limité (quelques e-mails par heure pour tout le projet). Il suffit pour des essais ; pour de vrais utilisateurs, configurez **Authentication → SMTP Settings** (Resend, Brevo…). Aucun changement de code n'est nécessaire. Avec la connexion par mot de passe, un e-mail n'est envoyé qu'à l'inscription et à la réinitialisation : la charge est bien moindre qu'avec un lien à chaque connexion.
7. Renseignez `public/config.js` avec `SUPABASE_URL` et `SUPABASE_ANON_KEY` (clé *anon/publishable* uniquement — **jamais** la clé `service_role`). `AUTH_REDIRECT_URL` reste vide : l'application renvoie vers sa propre adresse. Renseignez-la seulement pour imposer une autre adresse (qui doit alors figurer dans les Redirect URLs).
8. Premier administrateur, dans le SQL Editor :
   `update public.profiles set is_admin = true where email = 'vous@exemple.com';`
9. (Recommandé) Extension `pg_cron` : `select cron.schedule('purge-rl','*/30 * * * *','select private.purge_rate_limits()');`
10. `node tools/build.mjs` puis déployez le dossier `public/` (Netlify, Cloudflare Pages, Vercel, Firebase Hosting). Les fichiers `public/_headers` et `vercel.json` appliquent les en-têtes de sécurité.
    Domaine Supabase personnalisé : ajoutez-le dans `connect-src`, `img-src`, `media-src` (en-têtes **et** balise meta de `index.html`).

> Relancez `node tools/build.mjs` après toute modification de `public/` : il régénère la liste de cache et la version du service worker.

## Tests
`npm test` (unitaires + voix) · `npm run test:e2e` (scénarios complets avec Chromium contre un **faux** Supabase qui imite ses réponses) · `npm run test:sql` (sécurité sur un vrai PostgreSQL). Le parcours avec un vrai projet Supabase (envoi réel des e-mails) reste à essayer une fois après configuration.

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

## Comment fonctionne l'authentification
- **Inscription** (`signup.js`) : nom complet, e-mail, mot de passe + confirmation → `signUp` Supabase. Le nom complet part dans les métadonnées et la migration 0002 le copie dans le profil. Aucune session n'est ouverte avant le clic sur le lien de vérification. Une adresse déjà inscrite ne crée pas de doublon (Supabase répond de la même façon, l'écran invite à se connecter).
- **Vérification** : un e-mail à l'inscription, une seule fois. Le clic renvoie vers l'application ; `handleAuthRedirect()` (`public/js/services/auth.js`) fait valider les jetons par Supabase, crée la session, efface les jetons de l'adresse puis envoie vers l'onboarding (nom déjà pré-rempli) ou l'accueil. Formats pris en charge : `#access_token=…`, `?token_hash=…&type=…`, `#error=…` / `?error=…`. Lien expiré ou déjà utilisé : message clair, « Renvoyer l'e-mail de vérification » sur l'écran de connexion et d'inscription.
- **Connexion** (`login.js`) : e-mail + mot de passe (`/token?grant_type=password`), aucun e-mail envoyé. Un compte dont l'adresse n'est pas vérifiée est refusé (côté Supabase, qui ne délivre aucun jeton, et côté application, qui contrôle `email_confirmed_at`).
- **Session** : conservée dans l'appareil (même après fermeture du navigateur), jeton d'accès rafraîchi silencieusement, synchronisée entre onglets, effacée à la déconnexion volontaire. Équivalents supabase-js : `getSession()` = `currentSession()`, `onAuthStateChange` = `store.on('session', …)`. L'application appelle directement l'API d'authentification de Supabase (pas de bibliothèque tierce).
- **Mot de passe oublié** (`forgot.js`, `password.js`) : e-mail → lien → écran « Nouveau mot de passe » (impossible de le quitter sans l'avoir défini) → connexion normale.
- **Anciens utilisateurs** (connexion par code/lien magique, sans mot de passe) : leurs comptes, profils et factures ne sont pas touchés (même identifiant). Sur l'écran de connexion, « Mot de passe oublié ? » leur permet de choisir un mot de passe ; ceux qui sont encore connectés peuvent le faire dans **Profil → Mot de passe**. Leur adresse étant déjà vérifiée, aucune nouvelle vérification n'est demandée.
- Le lien de vérification d'une PWA iPhone installée s'ouvre dans Safari (stockage séparé) : après vérification, se connecter dans l'application avec e-mail et mot de passe.

## Amélioration : dictée, assistant vocal, PDF, mémoire (voir `docs/CHANGEMENTS-VOIX.md`)
Dictée comprise sans ponctuation, une carte par produit, confirmation vocale (« C'est bon ? »), corrections à la voix, mémoire personnelle des produits (table `user_products`, RLS), facture en PNG et en PDF, impression, une seule voix réglable dans le Profil, écran « Mes produits ».

## Limites assumées
- Aucune application n'est « impossible à pirater » : voir `docs/SECURITE.md` pour ce qui est protégé et ce qui ne l'est pas.
- Le PIN verrouille l'interface ; il ne chiffre pas les jetons stockés sur l'appareil.
- Le service d'e-mail par défaut de Supabase est limité (voir étape 6).
- Le nombre d'essais de mot de passe est limité par Supabase (protection contre le devinage), pas par l'application.
- La reconnaissance vocale de Chrome utilise un service du navigateur et nécessite Internet.
- Les numéros de téléphone déclarés ne sont pas vérifiés (affichés « non vérifié »).
- Messagerie par interrogation périodique (4 s dans une conversation ouverte, 15–30 s ailleurs), pas de temps réel.
- Modification d'une facture impossible hors-ligne.
