# Phase 2 — Correction intelligente, espace administrateur, personnalisation

## Migration à appliquer : `supabase/migrations/0004_admin_theme.sql`
Additive et idempotente (aucune table supprimée, aucun compte ni facture modifié). À exécuter dans Supabase → SQL Editor.

## Donner le rôle administrateur (jamais depuis l'application)
Dans le SQL Editor, avec votre e-mail :
`update public.profiles set is_admin = true where email = 'votre@email';`
Les utilisateurs n'ont aucun droit d'écriture sur `is_admin`. Toutes les fonctions `admin_*` vérifient le rôle côté serveur.

## Ce qui a été ajouté
- « Corriger ma facture » : à la voix (client, prix, quantité, ajout, suppression, « ajoute un autre produit », question de précision si ambigu) ou à la main.
- Espace admin (`#/admin`) : statistiques réelles, utilisateurs (suspension/réactivation avec motif), journal des actions, personnalisation (brouillon, aperçu, publication, restauration).
- Bucket `theme` (lecture publique, écriture réservée aux admins, 1 Mo, jpeg/png/webp).

## Limites
- Sentry n'est pas intégré : seules les erreurs signalées par l'application sont comptées.
- L'administrateur ne voit que des compteurs et données de compte, jamais conversations ni factures.
- Partages/téléchargements comptés seulement depuis l'activation du suivi.
- Testé sur Postgres local et faux Supabase, reconnaissance vocale simulée.
- Activez « Confirm email » dans Supabase (Authentication → Sign In / Providers → Email).
