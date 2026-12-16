# FACTURA — document de passation (état au 16/12/2026)

## Ce qu'est le projet
PWA de facturation vocale pour petits commerçants (F CFA). JavaScript sans framework (modules ES), Supabase (base, auth, stockage), hébergement Vercel. Aucun secret dans le code : `public/config.js` ne contient que l'URL Supabase et la clé publique « anon ».

## Où est quoi
- GitHub : Brahi07/factura, branche `main` (dernier commit : 47b8363). Vercel déploie automatiquement à chaque push sur `main`.
- Vercel : équipe `ibra17`, projet `factura-vercel-direct` (prj_8zMhPGjK9nzOXjARgi4POqgV8s78). Adresse : https://factura-vercel-direct.vercel.app
- Supabase : projet FACTURA `ovmfxixgtofkqeruvdic` (eu-west-2). Migrations 0001 à 0004 appliquées. Un seul administrateur : ibrahimodg548@gmail.com (rôle donné uniquement par SQL : `update public.profiles set is_admin = true where email = '…'`).

## Fonctionnalités en place
Auth e-mail + mot de passe, dictée vocale des factures, assistant vocal de confirmation, correction de facture (voix et manuel), mémoire personnelle des produits, factures PNG/PDF, messagerie, espace administrateur (`#/admin` : statistiques, utilisateurs, suspension, journal, personnalisation du thème).

## Règles de travail à respecter
1. Après toute modification de `public/` : `node tools/build.mjs` (régénère le service worker).
2. Tests : `npm test` ; `bash tests/sql/run.sh` (Postgres local) ; `node tests/e2e/smoke.mjs` ; `node tests/e2e/improve.mjs` ; `node tests/e2e/admin.mjs` (Chromium + faux Supabase, voix simulée).
3. Ne jamais appliquer de migration ni pousser en production sans l'accord du propriétaire. Migrations additives et rejouables dans `supabase/migrations/`.
4. Ne jamais afficher ni écrire de mots de passe, jetons ou clés secrètes. Le rôle admin ne s'attribue jamais depuis l'application.
5. L'administrateur ne lit jamais les conversations ni les factures personnelles.

## Limites connues / à faire
- Sentry n'est pas intégré (seules les erreurs signalées par l'application sont comptées).
- Tout a été testé en local avec reconnaissance vocale simulée ; pas d'essai sur de vrais téléphones.
- À activer dans Supabase par le propriétaire : « Confirm email », Site URL et Redirect URLs, protection contre les mots de passe compromis.
- Le thème publié n'a pas encore été essayé sur le site en ligne avec le vrai compte administrateur.
