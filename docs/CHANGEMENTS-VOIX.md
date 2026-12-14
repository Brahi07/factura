# Amélioration complète : dictée, voix, PDF, mémoire

## Ce qui change pour le commerçant
1. **Dictée comprise sans ponctuation.** « Ibrahim 20 sac de ciment 5500 francs » donne : client Ibrahim, 20 sacs de ciment, 5 500 F, montant 110 000 F. Plusieurs produits, remise et avance sont reconnus. Ce qui manque est marqué « à préciser » : rien n'est inventé.
2. **Page de vérification.** Une carte par produit (nom, quantité, prix, montant) avec Modifier, Corriger (à la voix) et Supprimer ; Ajouter un produit ; Remise, Avance, Montant restant ; tous les totaux se recalculent.
3. **Confirmation vocale.** L'application présente le client, chaque produit (« Ça fait … francs »), le total, puis pose une seule question : « C'est bon ? ». Réponses comprises : « C'est bon », « Le prix du ciment est 6 000 », « Ajoute 5 sacs de riz à 25 000 francs », « Supprime les tôles », « Mets 25 sacs de ciment », « Remise de 10 000 »…
4. **Mémoire personnelle** (table `user_products`, RLS) : noms, alias (« sac de siment » → « sacs de ciment »), unités, derniers prix. Les anciens prix sont seulement **proposés** (boutons à toucher). Écran « Mes produits » pour voir et oublier.
5. **Facture en image PNG et en PDF A4** (plusieurs pages si besoin), partage direct (WhatsApp…), téléchargement, impression.
6. **Une seule voix** pour la confirmation et la lecture des factures ; choix de la voix et de la vitesse dans le Profil.

## Base de données
Exécuter `supabase/migrations/0003_user_products.sql` dans le SQL Editor (rejouable). Aucune donnée existante n'est modifiée. Pas d'écriture directe dans la table : tout passe par la fonction `remember_products` (limites : 30 éléments par appel, 200 appels par heure, 500 produits par utilisateur).

## Tests (tous exécutés)
- `npm test` : 25 tests unitaires (analyse de la dictée, commandes vocales, scripts de confirmation, assistant, mémoire, alias, totaux).
- `bash tests/sql/run.sh` : tests SQL dont la séparation entre utilisateurs de `user_products`.
- `node tests/e2e/smoke.mjs` : parcours existant (inscription, connexion, factures, hors-ligne, messagerie, PIN…).
- `node tests/e2e/improve.mjs` : les 13 scénarios de la mission, dans Chromium, avec faux serveur Supabase.

## Limites connues
- Reconnaissance et synthèse vocales : celles du navigateur (Chrome/Android conseillé, Internet requis pour la dictée). Les tests utilisent une voix simulée ; non testé sur un vrai téléphone ni avec un vrai accent.
- L'analyse de la dictée est une analyse à règles : une phrase très inhabituelle peut laisser des champs « à préciser » (jamais de valeur inventée).
- Le PDF utilise les polices standard (caractères latins uniquement).
- Les messages texte de la conversation n'ont pas de bouton d'écoute (seules les factures se lisent).
